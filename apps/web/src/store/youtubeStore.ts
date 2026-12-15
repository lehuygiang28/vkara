import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { type YouTubeVideo } from '@vkara/youtube';
import { isTikTokPhotoPost } from '@vkara/tiktok';
import {
    ErrorCode,
    normalizePersistedRoom,
    isPlaybackPositionForActiveVideo,
    matchesPlaybackObservation,
    type PlaybackCommand,
    type Room,
    type ServerMessage,
} from '@vkara/room';
import { createMigratingPersistStorage } from '@/lib/persisted-storage';
import { useCuratedStore } from '@/store/curatedStore';
import { toast } from '@/hooks/use-toast';
import type { useScopedI18n } from '@/locales/client';
import { cancelPendingQueueAdd, confirmPendingQueueAdd } from '@/lib/queue-action-feedback';
import { getTikTokEmbedIsPaused, navigateTikTokPhotoTo, resetTikTokPhotoAfterReplay } from '@/lib/tiktok-playback-sync';
import { hasPendingTikTokEmbedPause } from '@/lib/tiktok-room-playback';
import {
    applyPlaybackIntent,
    applyPlaybackSeek,
    applyPlaybackVolume,
    bootstrapActivePlayback,
    isTikTokPlayback,
    syncTikTokPhotoIndex,
} from '@/lib/active-playback';
import {
    acknowledgeStalePlaybackCommand,
    cancelDeferredPlaybackCommand,
    clearPlaybackBroadcastSuppression,
    finishPlaybackRejoin,
    getDeferredPlaybackCommand,
    hasPendingPlaybackCommand,
    markServerPlaybackCommand,
    markPlaybackTrackChange,
    receivePlaybackCommand,
} from '@/lib/youtube-playback-sync';
import { shouldApplyRemoteVolumeChange } from '@/lib/remote-gesture-sync';
import { useRoomSettingsStore } from '@/store/roomSettingsStore';
import { useRoomRejoinSecretStore } from '@/store/roomRejoinSecretStore';
import { clearStaleRoomSession } from '@/lib/room-session-lifecycle';

export type TvLobbyBanner = {
    title: string;
    description: string;
};

const setTvLobbyBanner = (banner: TvLobbyBanner | null) =>
    useYouTubeStore.setState({ tvLobbyBanner: banner });

function showJoinFailure(
    isTvLayout: boolean,
    toastId: string,
    title: string,
    description: string,
): void {
    if (isTvLayout) {
        setTvLobbyBanner({ title, description });
        return;
    }
    toast({
        id: toastId,
        title,
        description,
        variant: 'error',
    });
}

export type YouTubeStoreLayoutMode = 'both' | 'remote' | 'player';
export type LayoutModeSource = 'auto' | 'url' | 'user';

interface YouTubeState {
    wsId: string | null;
    participantId: string | null;
    player: YT.Player | null;
    volume: number;
    currentTab: string;
    room: Omit<Room, 'clients'> | null;
    playbackCommandSeen: PlaybackCommand | null;
    isLoading: boolean;
    error: string | null;
    layoutMode: YouTubeStoreLayoutMode;
    layoutModeSource: LayoutModeSource;
    /** When true, TV mode skips auto createRoom and shows the lobby instead. */
    tvSuppressAutoCreate: boolean;
    /** Non-toast join error banner shown on the TV lobby. */
    tvLobbyBanner: TvLobbyBanner | null;

    setWsId: (wsId: string | null) => void;
    setPlayer: (player: YT.Player | null) => void;
    recoverPlaybackCommand: () => boolean;
    setVolume: (volume: number) => void;
    setCurrentTab: (currentTab: string) => void;
    setRoom: (room: Omit<Room, 'clients'> | null) => void;
    setIsLoading: (isLoading: boolean) => void;
    setError: (error: string | null) => void;
    setLayoutMode: (mode: YouTubeStoreLayoutMode, source?: LayoutModeSource) => void;
    enableAutoLayoutMode: () => void;
    applyAutoLayoutMode: (suggested: YouTubeStoreLayoutMode) => void;
    enterTvLobby: () => void;

    addVideo: (video: YouTubeVideo) => void;
    removeVideo: (videoId: string) => void;
    playNow: (video: YouTubeVideo) => void;
    nextVideo: () => void;
    setIsPlaying: (isPlaying: boolean) => void;
    handleServerMessage: (
        message: ServerMessage,
        t: ReturnType<typeof useScopedI18n>,
        options?: { isTvLayout?: boolean },
    ) => void;
}

function isCommandForRoom(command: PlaybackCommand, room: NonNullable<YouTubeState['room']>): boolean {
    return (
        command.roomId === room.id &&
        command.videoId === room.playingNow?.id &&
        typeof command.commandId === 'string' &&
        command.commandId.length > 0 &&
        Number.isSafeInteger(command.playbackEpoch) &&
        command.playbackEpoch >= 0 &&
        Number.isSafeInteger(command.revision) &&
        command.revision > 0 &&
        Number.isFinite(command.currentTime) &&
        (command.kind === 'seek'
            ? command.currentTime >= 0
            : command.kind === 'replay' && command.currentTime === 0)
    );
}

function hasSeenCommand(seen: PlaybackCommand | null, command: PlaybackCommand): boolean {
    return (
        seen?.roomId === command.roomId &&
        (seen.playbackEpoch > command.playbackEpoch ||
            (seen.playbackEpoch === command.playbackEpoch && seen.revision >= command.revision))
    );
}

function applyCommandSeek(state: YouTubeState, room: NonNullable<YouTubeState['room']>, command: PlaybackCommand) {
    markServerPlaybackCommand();
    const applied = applyPlaybackSeek({ video: room.playingNow, youtubePlayer: state.player, seconds: command.currentTime });
    if (applied && command.kind === 'replay' && isTikTokPhotoPost({ video: room.playingNow })) {
        resetTikTokPhotoAfterReplay(room.tiktokPhotoIndex ?? 0);
    }
    clearPlaybackBroadcastSuppression();
    return applied;
}

export const useYouTubeStore = create(
    persist<YouTubeState>(
        (set, get) => ({
            wsId: null,
            participantId: null,
            player: null,
            volume: 100,
            currentTab: 'search',
            room: null,
            playbackCommandSeen: null,
            isLoading: false,
            error: null,
            layoutMode: 'remote',
            layoutModeSource: 'auto',
            tvSuppressAutoCreate: false,
            tvLobbyBanner: null,

            setWsId: (wsId) => set({ wsId }),
            setPlayer: (player) => set({ player }),
            recoverPlaybackCommand: () => {
                const state = get();
                const { room } = state;
                const latest = room?.latestPlaybackCommand;
                if (!room || !latest || !isCommandForRoom(latest, room) ||
                    latest.playbackEpoch !== room.playbackEpoch || hasSeenCommand(state.playbackCommandSeen, latest) ||
                    hasPendingPlaybackCommand() || !applyCommandSeek(state, room, latest)) return false;
                set({ playbackCommandSeen: latest });
                return true;
            },
            setVolume: (volume) => set({ volume }),
            setCurrentTab: (currentTab) => {
                set({ currentTab });
                const curated = useCuratedStore.getState();
                curated.setImportPlaylistPanelOpen(false);
                curated.closeCuratedPreview({ restoreReturnTo: false });
            },
            setRoom: (room) => {
                if (!room) markPlaybackTrackChange();
                set({
                    room: room ? normalizePersistedRoom(room) : null,
                    ...(room ? {} : { player: null, playbackCommandSeen: null }),
                });
            },
            setIsLoading: (isLoading) => set({ isLoading }),
            setError: (error) => set({ error }),
            setLayoutMode: (layoutMode, source = 'user') => {
                if (layoutMode === 'remote') {
                    return set({ layoutMode: 'remote', layoutModeSource: source, player: null });
                }
                return set({ layoutMode, layoutModeSource: source });
            },
            enableAutoLayoutMode: () => set({ layoutModeSource: 'auto' }),
            applyAutoLayoutMode: (suggested) =>
                set((state) => {
                    if (state.layoutModeSource !== 'auto') {
                        return state;
                    }
                    if (suggested === 'remote') {
                        return { layoutMode: 'remote', player: null };
                    }
                    return { layoutMode: suggested };
                }),
            enterTvLobby: () => {
                markPlaybackTrackChange();
                set({ room: null, player: null, playbackCommandSeen: null, tvSuppressAutoCreate: true });
            },

            addVideo: (video) =>
                set((state) => ({
                    room: state.room
                        ? {
                              ...state.room,
                              videoQueue: [...state.room.videoQueue, video],
                          }
                        : null,
                })),

            removeVideo: (videoId) =>
                set((state) => ({
                    room: state.room
                        ? {
                              ...state.room,
                              videoQueue: state.room.videoQueue.filter((v) => v.id !== videoId),
                          }
                        : null,
                })),

            playNow: (video) =>
                set((state) => ({
                    room: state.room
                        ? {
                              ...state.room,
                              playingNow: video,
                              isPlaying: true,
                              currentTime: 0,
                              videoQueue: state.room.videoQueue.filter((v) => v.id !== video.id),
                              historyQueue: state.room.playingNow
                                  ? [state.room.playingNow, ...state.room.historyQueue]
                                  : state.room.historyQueue,
                          }
                        : null,
                })),

            nextVideo: () =>
                set((state) => {
                    if (!state.room) return { room: null };
                    const nextVideo = state.room.videoQueue[0];
                    return {
                        room: {
                            ...state.room,
                            playingNow: nextVideo || null,
                            isPlaying: Boolean(nextVideo),
                            currentTime: 0,
                            videoQueue: state.room.videoQueue.slice(1),
                            historyQueue: state.room.playingNow
                                ? [state.room.playingNow, ...state.room.historyQueue]
                                : state.room.historyQueue,
                        },
                    };
                }),

            setIsPlaying: (isPlaying) =>
                set((state) => ({
                    room: state.room ? { ...state.room, isPlaying } : null,
                })),

            handleServerMessage: (message, t, options) => {
                const isTvLayout = options?.isTvLayout ?? false;

                switch (message.type) {
                    case 'roomJoined': {
                        const joinedRoom = normalizePersistedRoom(message.room);
                        const roomVolume = Math.min(100, Math.max(0, joinedRoom?.volume ?? 100));
                        if (joinedRoom?.id) {
                            useRoomRejoinSecretStore.getState().commitPassword(joinedRoom.id);
                        }
                        useRoomSettingsStore.getState().resetJoinFormState();
                        setTvLobbyBanner(null);
                        set((state) => {
                            const sameRoom = state.room?.id === joinedRoom?.id &&
                                state.room?.creatorId === joinedRoom?.creatorId;
                            const retainedVideo = sameRoom && joinedRoom?.playingNow &&
                                state.room?.playingNow?.id === joinedRoom.playingNow.id;
                            const sameOccurrence = retainedVideo &&
                                (state.room?.playbackEpoch ?? 0) === (joinedRoom?.playbackEpoch ?? 0);
                            const participantId = message.yourParticipantId ?? null;
                            if (!sameOccurrence) markPlaybackTrackChange();
                            else if (state.participantId !== participantId) cancelDeferredPlaybackCommand();
                            const latest = joinedRoom?.latestPlaybackCommand;
                            let playbackCommandSeen = sameRoom ? state.playbackCommandSeen : null;
                            let room = joinedRoom;
                            if (joinedRoom && retainedVideo && !sameOccurrence) {
                                markServerPlaybackCommand();
                                applyPlaybackSeek({ video: joinedRoom.playingNow, youtubePlayer: state.player, seconds: joinedRoom.currentTime });
                                if (isTikTokPhotoPost({ video: joinedRoom.playingNow })) {
                                    navigateTikTokPhotoTo(joinedRoom.tiktokPhotoIndex ?? 0);
                                }
                                clearPlaybackBroadcastSuppression();
                            }
                            if (
                                joinedRoom && latest && isCommandForRoom(latest, joinedRoom) &&
                                latest.playbackEpoch === joinedRoom.playbackEpoch &&
                                !hasSeenCommand(playbackCommandSeen, latest)
                            ) {
                                if (!sameOccurrence) {
                                    playbackCommandSeen = latest;
                                } else {
                                    const result = receivePlaybackCommand(latest.commandId, { rejoining: true, kind: latest.kind });
                                    if (result === 'acknowledged' ||
                                        (result === 'apply' && applyCommandSeek(state, joinedRoom, latest))) {
                                        playbackCommandSeen = latest;
                                    }
                                    if (result === 'apply') room = { ...joinedRoom, currentTime: latest.currentTime };
                                }
                            }
                            const deferred = getDeferredPlaybackCommand();
                            if (room && deferred) {
                                room = {
                                    ...room,
                                    currentTime: deferred.seconds,
                                    isPlaying: room.isPlaying || deferred.kind === 'replay' || Boolean(deferred.priorReplayId),
                                };
                            }
                            const unconfirmed = finishPlaybackRejoin();
                            if (unconfirmed?.appliedLocally && room && (!latest || hasSeenCommand(state.playbackCommandSeen, latest))) {
                                // The snapshot does not confirm the optimistic position. Restore it locally, never resend.
                                markServerPlaybackCommand();
                                applyPlaybackSeek({ video: room.playingNow, youtubePlayer: state.player, seconds: room.currentTime });
                                clearPlaybackBroadcastSuppression();
                            }
                            if (unconfirmed?.appliedReplayId && unconfirmed.appliedReplayId !== latest?.commandId &&
                                room && isTikTokPhotoPost({ video: room.playingNow })) {
                                // The optimistic navigation can still be in flight, even if the reported slide matches.
                                navigateTikTokPhotoTo(room.tiktokPhotoIndex ?? 0);
                            }
                            bootstrapActivePlayback({
                                video: room?.playingNow,
                                youtubePlayer: state.player,
                                roomVolume,
                                roomIsPlaying: Boolean(room?.isPlaying && !hasPendingTikTokEmbedPause(room)),
                            });
                            return {
                                room,
                                playbackCommandSeen,
                                wsId: message.yourId,
                                participantId,
                                volume: roomVolume,
                            };
                        });
                        break;
                    }
                    case 'roomUpdate':
                        set((state) => {
                            const updatedRoom = normalizePersistedRoom(message.room);
                            if (!state.room || !updatedRoom || state.room.id !== updatedRoom.id) {
                                return state;
                            }
                            if ((updatedRoom.playbackEpoch ?? 0) < (state.room.playbackEpoch ?? 0)) {
                                return state;
                            }
                            const prevPlayingId = state.room?.playingNow?.id ?? null;
                            const nextPlayingId = updatedRoom?.playingNow?.id ?? null;
                            const prevPlaying = state.room.isPlaying;
                            const sameOccurrence = prevPlayingId === nextPlayingId &&
                                (state.room.playbackEpoch ?? 0) === (updatedRoom.playbackEpoch ?? 0);
                            if (!sameOccurrence) {
                                markPlaybackTrackChange();
                            } else {
                                const previous = state.room.latestPlaybackCommand;
                                if (previous && previous.revision > (updatedRoom.latestPlaybackCommand?.revision ?? 0)) {
                                    updatedRoom.latestPlaybackCommand = previous;
                                    updatedRoom.currentTime = state.room.currentTime;
                                    updatedRoom.isPlaying = prevPlaying;
                                    updatedRoom.tiktokPhotoIndex = state.room.tiktokPhotoIndex;
                                    updatedRoom.tiktokPhotoMaxIndex = state.room.tiktokPhotoMaxIndex;
                                } else if (hasPendingPlaybackCommand()) {
                                    updatedRoom.currentTime = state.room.currentTime;
                                }
                                const deferred = getDeferredPlaybackCommand();
                                if (deferred?.kind === 'replay' || deferred?.priorReplayId) updatedRoom.isPlaying = true;
                            }
                            const nextPlaying = updatedRoom.isPlaying;
                            const updatedPlaying = updatedRoom?.playingNow;
                            if (
                                updatedPlaying &&
                                prevPlayingId === nextPlayingId &&
                                 prevPlaying !== nextPlaying &&
                                 !(nextPlaying && hasPendingTikTokEmbedPause(updatedRoom))
                            ) {
                                applyPlaybackIntent({
                                    video: updatedPlaying,
                                    youtubePlayer: state.player,
                                    isPlaying: nextPlaying ?? false,
                                });
                            }
                            confirmPendingQueueAdd(state.room, updatedRoom);
                            return { room: updatedRoom };
                        });
                        break;
                    case 'leftRoom':
                        markPlaybackTrackChange();
                        set((state) => {
                            if (state.room?.id) {
                                useRoomRejoinSecretStore.getState().forgetPassword(state.room.id);
                            }
                            return {
                                room: null,
                                playbackCommandSeen: null,
                                participantId: null,
                                player: null,
                                tvSuppressAutoCreate:
                                    state.tvSuppressAutoCreate || Boolean(options?.isTvLayout),
                            };
                        });
                        break;
                    case 'roomClosed':
                        markPlaybackTrackChange();
                        set((state) => {
                            if (state.room?.id) {
                                useRoomRejoinSecretStore.getState().forgetPassword(state.room.id);
                            }
                            return {
                                room: null,
                                playbackCommandSeen: null,
                                participantId: null,
                                player: null,
                                tvSuppressAutoCreate:
                                    state.tvSuppressAutoCreate || Boolean(options?.isTvLayout),
                            };
                        });
                        if (!isTvLayout) {
                            toast({
                                id: 'room-closed',
                                title: t('roomClosed'),
                                description: t('roomClosedDescription'),
                                variant: 'error',
                            });
                        }
                        break;
                    case 'kicked':
                        markPlaybackTrackChange();
                        set((state) => {
                            if (state.room?.id) {
                                useRoomRejoinSecretStore.getState().forgetPassword(state.room.id);
                            }
                            return {
                                room: null,
                                playbackCommandSeen: null,
                                participantId: null,
                                player: null,
                                tvSuppressAutoCreate:
                                    state.tvSuppressAutoCreate || Boolean(options?.isTvLayout),
                            };
                        });
                        showJoinFailure(
                            isTvLayout,
                            'room-kicked',
                            t('kicked'),
                            t('kickedDescription'),
                        );
                        break;
                    case 'roomNotFound':
                        clearStaleRoomSession({
                            isTvLayout,
                            roomId: useYouTubeStore.getState().room?.id,
                        });
                        showJoinFailure(
                            isTvLayout,
                            'room-not-found',
                            t('roomNotFound'),
                            t('roomNotFoundDescription'),
                        );
                        break;
                    case 'currentTimeChanged':
                        set((state) => {
                            const { room } = state;
                            if (
                                 !room ||
                                 hasPendingPlaybackCommand() ||
                                 !matchesPlaybackObservation(room, message.observation) ||
                                !isPlaybackPositionForActiveVideo(
                                    room.playingNow?.id,
                                    message.videoId,
                                ) ||
                                !Number.isFinite(message.currentTime) ||
                                message.currentTime <= room.currentTime
                            ) {
                                return state;
                            }
                            return { room: { ...room, currentTime: message.currentTime } };
                        });
                        break;
                    case 'playbackSeeked':
                    case 'replay':
                        set((state) => {
                            const { room } = state;
                            if (!room?.playingNow) return state;
                            const { command } = message;
                            const isReplay = message.type === 'replay';
                            if (!command || command.kind !== (isReplay ? 'replay' : 'seek') ||
                                !isCommandForRoom(command, room) || command.playbackEpoch !== (room.playbackEpoch ?? 0)) return state;
                            if (
                                (room.latestPlaybackCommand?.playbackEpoch === command.playbackEpoch &&
                                    room.latestPlaybackCommand.revision > command.revision) ||
                                hasSeenCommand(state.playbackCommandSeen, command)
                            ) {
                                return acknowledgeStalePlaybackCommand(command.commandId) ? { room } : state;
                            }

                            const result = receivePlaybackCommand(command.commandId, { kind: command.kind });
                            const nextRoom = {
                                ...room,
                                latestPlaybackCommand: command,
                                ...(isReplay ? { isPlaying: true, tiktokPhotoIndex: 0 } : {}),
                                currentTime: result === 'superseded' ? room.currentTime : command.currentTime,
                            };
                            const applied = result === 'acknowledged' ||
                                (result === 'apply' && applyCommandSeek(state, nextRoom, command));
                            if (isReplay) {
                                const iframeNeedsReplayResume = result === 'apply' &&
                                    isTikTokPlayback({ video: room.playingNow }) && getTikTokEmbedIsPaused();
                                if ((!room.isPlaying || iframeNeedsReplayResume) && !hasPendingTikTokEmbedPause(nextRoom)) {
                                    applyPlaybackIntent({
                                        video: room.playingNow,
                                        youtubePlayer: state.player,
                                        isPlaying: true,
                                    });
                                }
                                clearPlaybackBroadcastSuppression();
                            }
                            return {
                                playbackCommandSeen: applied ? command : state.playbackCommandSeen,
                                room: nextRoom,
                            };
                        });
                        break;
                    case 'volumeChanged':
                        {
                            const volume = Math.min(100, Math.max(0, message.volume));
                            if (!shouldApplyRemoteVolumeChange(volume)) {
                                break;
                            }
                            set((state) => {
                                applyPlaybackVolume({
                                    video: state.room?.playingNow,
                                    youtubePlayer: state.player,
                                    volume,
                                });
                                return { ...state, volume };
                            });
                        }
                        break;
                    case 'play':
                        {
                            clearPlaybackBroadcastSuppression();
                            set((state) => {
                                applyPlaybackIntent({
                                    video: state.room?.playingNow,
                                    youtubePlayer: state.player,
                                    isPlaying: true,
                                });
                                return {
                                    ...state,
                                    room: state.room ? { ...state.room, isPlaying: true } : null,
                                };
                            });
                        }
                        break;
                    case 'pause':
                        {
                            clearPlaybackBroadcastSuppression();
                            set((state) => {
                                applyPlaybackIntent({
                                    video: state.room?.playingNow,
                                    youtubePlayer: state.player,
                                    isPlaying: false,
                                });
                                return {
                                    ...state,
                                    room: state.room ? { ...state.room, isPlaying: false } : null,
                                };
                            });
                        }
                        break;
                    case 'tiktokPhotoIndexChanged':
                        {
                            set((state) => {
                                 const { room } = state;
                                 const activeVideoId = room?.playingNow?.id ?? null;
                                 if (
                                     !room ||
                                     (message.observation && (hasPendingPlaybackCommand() || !matchesPlaybackObservation(room, message.observation))) ||
                                     (message.videoId != null && message.videoId !== activeVideoId)
                                ) {
                                    return state;
                                }

                                const playing = state.room?.playingNow;
                                syncTikTokPhotoIndex({ video: playing, index: message.index });

                                return {
                                    ...state,
                                    room: state.room
                                        ? {
                                              ...state.room,
                                              tiktokPhotoIndex: message.index,
                                              tiktokPhotoMaxIndex: message.maxIndex,
                                          }
                                        : null,
                                };
                            });
                        }
                        break;
                    case 'errorWithCode':
                        {
                            switch (message.code) {
                                case ErrorCode.ROOM_NOT_FOUND:
                                    clearStaleRoomSession({
                                        isTvLayout,
                                        roomId: useYouTubeStore.getState().room?.id,
                                    });
                                    showJoinFailure(
                                        isTvLayout,
                                        'room-not-found',
                                        t('roomNotFound'),
                                        t('roomNotFoundDescription'),
                                    );
                                    break;
                                case ErrorCode.NOT_IN_ROOM:
                                    // Auto rejoin in WebSocketProvider — no toast (ConnectionStatusToast when WS is down).
                                    break;
                                case ErrorCode.INCORRECT_PASSWORD:
                                    clearStaleRoomSession({
                                        isTvLayout,
                                        roomId: useYouTubeStore.getState().room?.id,
                                    });
                                    showJoinFailure(
                                        isTvLayout,
                                        'incorrect-password',
                                        t('incorrectPassword'),
                                        t('incorrectPasswordDescription'),
                                    );
                                    break;
                                case ErrorCode.ROOM_LOCKED:
                                    clearStaleRoomSession({
                                        isTvLayout,
                                        roomId: useYouTubeStore.getState().room?.id,
                                    });
                                    showJoinFailure(
                                        isTvLayout,
                                        'room-locked',
                                        t('roomLocked'),
                                        t('roomLockedJoinDescription'),
                                    );
                                    break;
                                case ErrorCode.NOT_HOST:
                                    toast({
                                        id: 'not-host',
                                        title: t('notHost'),
                                        description: t('notHostDescription'),
                                        variant: 'error',
                                    });
                                    break;
                                case ErrorCode.ALREADY_IN_QUEUE:
                                    cancelPendingQueueAdd({ dismissVisible: true });
                                    toast({
                                        id: 'already-in-queue',
                                        title: t('alreadyInQueue'),
                                        description: t('alreadyInQueueDescription'),
                                        variant: 'warning',
                                    });
                                    break;
                                case ErrorCode.VIDEO_NOT_EMBEDDABLE:
                                    cancelPendingQueueAdd({ dismissVisible: true });
                                    toast({
                                        id: 'video-not-embeddable',
                                        title: t('videoNotEmbeddable'),
                                        description: t('videoNotEmbeddableDescription'),
                                        variant: 'error',
                                    });
                                    break;
                                case ErrorCode.REJOIN_ROOM_NOT_FOUND:
                                    clearStaleRoomSession({
                                        isTvLayout,
                                        roomId: useYouTubeStore.getState().room?.id,
                                    });
                                    showJoinFailure(
                                        isTvLayout,
                                        'room-not-found',
                                        t('roomNotFound'),
                                        t('roomNotFoundDescription'),
                                    );
                                    break;
                                default:
                                    break;
                            }
                        }
                        break;
                    default:
                        break;
                }
            },
        }),
        {
            name: 'youtube-storage',
            version: 2,
            migrate: (persisted) => persisted as YouTubeState,
            storage: createJSONStorage(() => createMigratingPersistStorage()),
            partialize: (state) => {
                // Persist cold session identity only — never hot room snapshots / currentTime.
                // Rejoin password lives in roomRejoinSecretStore; legacy password kept for older sessions.
                const coldRoom = state.room
                    ? normalizePersistedRoom({
                          id: state.room.id,
                          password: state.room.password,
                          hasPassword: Boolean(state.room.hasPassword ?? state.room.password),
                      })
                    : null;

                return {
                    wsId: state.wsId,
                    volume: state.volume,
                    currentTab: state.currentTab,
                    room: coldRoom,
                    isLoading: false,
                    error: null,
                    // Auto mode is re-derived from viewport on load; still store current value for non-auto.
                    layoutMode: state.layoutMode,
                    // Session-only URL override must not stick onto a later phone visit.
                    layoutModeSource:
                        state.layoutModeSource === 'url' ? 'auto' : state.layoutModeSource,
                    tvSuppressAutoCreate: false,
                    tvLobbyBanner: null,
                    player: null,
                } as YouTubeState;
            },
            merge: (persistedState, currentState) => {
                const persisted = persistedState as Partial<YouTubeState>;
                // Strip hot fields even when loading legacy full-room blobs.
                const room = persisted.room
                    ? normalizePersistedRoom({
                          id: persisted.room.id,
                          password: persisted.room.password,
                          hasPassword: persisted.room.hasPassword,
                      })
                    : null;
                const layoutModeSource =
                    persisted.layoutModeSource === 'url'
                        ? 'auto'
                        : (persisted.layoutModeSource ?? 'auto');
                const merged = {
                    ...currentState,
                    wsId: persisted.wsId ?? currentState.wsId,
                    volume:
                        typeof persisted.volume === 'number'
                            ? persisted.volume
                            : currentState.volume,
                    currentTab: persisted.currentTab ?? currentState.currentTab,
                    room,
                    player: null,
                    layoutModeSource,
                    tvSuppressAutoCreate: false,
                    tvLobbyBanner: null,
                };

                if (layoutModeSource === 'auto') {
                    return {
                        ...merged,
                        layoutMode: currentState.layoutMode,
                    };
                }
                return {
                    ...merged,
                    layoutMode: persisted.layoutMode ?? currentState.layoutMode,
                };
            },
        },
    ),
);
