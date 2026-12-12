import { useCallback, useEffect, useRef } from 'react';

import { toast } from '@/hooks/use-toast';
import { useEffectiveLayoutMode } from '@/hooks/use-viewport-layout';
import { useWaitForRoomSession } from '@/hooks/use-room-session-ready';
import { registerPendingQueueAdd } from '@/lib/queue-action-feedback';
import { isCurrentlyPlaying, isVideoInRoom } from '@/lib/room-queue';
import { toastSessionNotReady } from '@/lib/session-toast';
import { captureTvRoomSnapshot, recoverTvRoom } from '@/lib/tv-room-recovery';
import { useI18n, useScopedI18n } from '@/locales/client';
import { useWebSocket } from '@/providers/websocket-provider';
import {
    applyPlaybackIntent,
    applyPlaybackSeek,
    applyPlaybackVolume,
    isTikTokPlayback,
    readPlaybackPositionSeconds,
    syncTikTokPhotoIndex,
} from '@/lib/active-playback';
import { clearTikTokBackgroundResumeIntent } from '@/lib/tiktok-room-playback';
import {
    cancelDeferredPlaybackCommand,
    clearPlaybackBroadcastSuppression,
    hasPendingPlaybackCommand,
    markLocalPlaybackCommand,
    markPlaybackCommandSent,
    markServerPlaybackCommand,
    isPlaybackCommandAwaitingEcho,
} from '@/lib/youtube-playback-sync';
import { useYouTubeStore } from '@/store/youtubeStore';
import { useWebSocketStore } from '@/store/websocketStore';
import { getTikTokPhotoMaxIndex, isTikTokPhotoPost } from '@vkara/tiktok';
import { observePlayback } from '@vkara/room';
import type { YouTubeVideo } from '@vkara/youtube';

const ACTION_FEEDBACK_DURATION_MS = 2000;

export type PlayerAction = {
    handlePlayerPlay: () => void;
    handlePlayerPause: () => void;
    handleReplayVideo: () => void;
    handleSeekToSeconds: (seconds: number) => void;
    handleSeekRelative: (deltaSeconds: number) => void;
    handleTikTokPhotoNavigate: (delta: -1 | 1) => void;
    handlePlayVideoNow: (video: YouTubeVideo) => void;
    handleAddVideoToQueue: (video: YouTubeVideo) => void;
    handlePlayNextVideo: () => void;
    handleRemoveVideoFromQueue: (video: YouTubeVideo) => void;
    handleSetVideoVolume: (volume: number) => void;
    handleMoveVideoToTop: (video: YouTubeVideo) => void;
    handleShuffleQueue: () => void;
    handleClearQueue: () => void;
    handleClearHistory: () => void;
    handleAddVideoAndMoveToTop: (video: YouTubeVideo) => void;
    handleAddVideos: (videos: YouTubeVideo[]) => void;
    handleImportPlaylist: (playlistUrlOrId: string) => void;
};

const CREATE_ROOM_TIMEOUT_MS = 15000;
const ACTION_COOLDOWN_MS = 600;

function truncateVideoTitle(title: string, max = 52): string {
    if (title.length <= max) return title;
    return `${title.slice(0, max - 1)}…`;
}

export const usePlayerAction = (): PlayerAction => {
    const t = useI18n();
    const tJoinLobby = useScopedI18n('joinLobby');
    const { ensureConnectedAndSend } = useWebSocket();
    const roomId = useYouTubeStore((s) => s.room?.id);
    const playingNowId = useYouTubeStore((s) => s.room?.playingNow?.id);
    const { effectiveLayoutMode } = useEffectiveLayoutMode();
    const waitForRoomSession = useWaitForRoomSession();
    const actionCooldownRef = useRef<Map<string, number>>(new Map());

    useEffect(() => {
        actionCooldownRef.current.clear();
    }, [playingNowId]);

    const isActionCoolingDown = useCallback((key: string) => {
        const until = actionCooldownRef.current.get(key) ?? 0;
        return Date.now() < until;
    }, []);

    const markActionCooldown = useCallback((key: string) => {
        actionCooldownRef.current.set(key, Date.now() + ACTION_COOLDOWN_MS);
    }, []);

    const notifySessionNotReady = useCallback(() => {
        toastSessionNotReady({
            title: t('toast.sessionNotReady'),
            description: t('toast.sessionNotReadyDescription'),
        });
    }, [t]);

    const createRoomIfNeeded = useCallback(async (): Promise<boolean> => {
        if (roomId) return true;

        if (effectiveLayoutMode === 'remote') {
            toast({
                id: 'join-required',
                title: tJoinLobby('joinRequiredTitle'),
                description: tJoinLobby('joinRequiredDescription'),
                variant: 'error',
            });
            return false;
        }

        const snapshot = captureTvRoomSnapshot(useYouTubeStore.getState().room);
        recoverTvRoom(ensureConnectedAndSend, snapshot);

        if (useYouTubeStore.getState().room?.id) {
            return true;
        }

        try {
            await Promise.race([
                new Promise<void>((resolve) => {
                    const unsubscribe = useYouTubeStore.subscribe((state) => {
                        if (state.room?.id) {
                            unsubscribe();
                            resolve();
                        }
                    });
                }),
                new Promise<void>((_, reject) => {
                    setTimeout(
                        () => reject(new Error('createRoomTimeout')),
                        CREATE_ROOM_TIMEOUT_MS,
                    );
                }),
            ]);
            return true;
        } catch {
            notifySessionNotReady();
            return false;
        }
    }, [roomId, effectiveLayoutMode, ensureConnectedAndSend, tJoinLobby, notifySessionNotReady]);

    const ensureRoomReady = useCallback(async (): Promise<boolean> => {
        if (roomId) {
            if (!(await waitForRoomSession())) {
                notifySessionNotReady();
                return false;
            }
            return true;
        }

        return createRoomIfNeeded();
    }, [roomId, waitForRoomSession, createRoomIfNeeded, notifySessionNotReady]);

    const handleAddVideoToQueue = useCallback(
        async (video: YouTubeVideo) => {
            const cooldownKey = `add:${video.id}`;
            if (isActionCoolingDown(cooldownKey)) return;
            if (!(await ensureRoomReady())) return;

            const currentRoom = useYouTubeStore.getState().room;
            if (isVideoInRoom(currentRoom, video.id)) {
                toast({
                    title: t('toast.alreadyInQueue'),
                    description: t('toast.alreadyInQueueDescription'),
                    variant: 'warning',
                });
                return;
            }

            markActionCooldown(cooldownKey);
            registerPendingQueueAdd({
                videoIds: [video.id],
                title: t('toast.addVideoHandler'),
                description: truncateVideoTitle(video.title),
                variant: 'success',
                duration: ACTION_FEEDBACK_DURATION_MS,
            });
            ensureConnectedAndSend({ type: 'addVideo', video });
        },
        [ensureRoomReady, ensureConnectedAndSend, t, isActionCoolingDown, markActionCooldown],
    );

    const handlePlayNextVideo = useCallback(async () => {
        if (!(await ensureRoomReady())) return;
        ensureConnectedAndSend({ type: 'nextVideo' });
        toast({
            title: t('toast.nextVideoHandler'),
            variant: 'info',
            duration: ACTION_FEEDBACK_DURATION_MS,
        });
    }, [ensureRoomReady, ensureConnectedAndSend, t]);

    const handleRemoveVideoFromQueue = useCallback(
        async (video: YouTubeVideo) => {
            if (!(await ensureRoomReady())) return;
            ensureConnectedAndSend({ type: 'removeVideoFromQueue', videoId: video.id });
            toast({
                title: t('toast.removeVideoHandler'),
                description: truncateVideoTitle(video.title),
                duration: ACTION_FEEDBACK_DURATION_MS,
            });
        },
        [ensureRoomReady, ensureConnectedAndSend, t],
    );

    const handleSetVideoVolume = useCallback(
        async (volume: number) => {
            const clamped = Math.min(100, Math.max(0, volume));
            const { setVolume, player, room } = useYouTubeStore.getState();
            setVolume(clamped);
            applyPlaybackVolume({
                video: room?.playingNow,
                youtubePlayer: player,
                volume: clamped,
            });
            if (!(await ensureRoomReady())) return;
            ensureConnectedAndSend({ type: 'setVolume', volume: clamped });
        },
        [ensureRoomReady, ensureConnectedAndSend],
    );

    const handlePlayerPlay = useCallback(async () => {
        if (!(await ensureRoomReady())) return;
        markServerPlaybackCommand();
        const { room, player, setIsPlaying } = useYouTubeStore.getState();
        applyPlaybackIntent({
            video: room?.playingNow,
            youtubePlayer: player,
            isPlaying: true,
        });
        setIsPlaying(true);
        ensureConnectedAndSend({ type: 'play' });
    }, [ensureRoomReady, ensureConnectedAndSend]);

    const handlePlayerPause = useCallback(async () => {
        if (!(await ensureRoomReady())) return;
        const { room, player, setIsPlaying } = useYouTubeStore.getState();
        if (!room) return;
        markServerPlaybackCommand();
        if (isTikTokPlayback({ video: room?.playingNow })) {
            clearTikTokBackgroundResumeIntent();
        }
        applyPlaybackIntent({
            video: room?.playingNow,
            youtubePlayer: player,
            isPlaying: false,
        });
        setIsPlaying(false);
        ensureConnectedAndSend({ type: 'pause', observation: observePlayback(room) });
    }, [ensureRoomReady, ensureConnectedAndSend]);

    const clampSeekSeconds = useCallback((seconds: number): number | null => {
        const room = useYouTubeStore.getState().room;
        if (!room?.playingNow || !Number.isFinite(seconds)) {
            return null;
        }

        const duration = room.playingNow.duration;
        const clamped =
            typeof duration === 'number' && duration > 0
                ? Math.min(duration, Math.max(0, Math.floor(seconds)))
                : Math.max(0, Math.floor(seconds));
        return clamped;
    }, []);

    const getSeekBaseSeconds = useCallback((): number => {
        const { room, player } = useYouTubeStore.getState();
        if (!room?.playingNow) {
            return 0;
        }
        if (hasPendingPlaybackCommand()) return room.currentTime;
        return (
            readPlaybackPositionSeconds({
                video: room.playingNow,
                youtubePlayer: player,
                roomIsPlaying: room.isPlaying ?? false,
                roomCurrentTime: room.currentTime ?? 0,
            }) ??
            room.currentTime ??
            0
        );
    }, []);

    const runLocalPlaybackCommand = useCallback(
        async (kind: 'seek' | 'replay', seconds: number) => {
            const { player, room: original } = useYouTubeStore.getState();
            if (!original?.playingNow) return;
            // Some player adapters emit state changes while a seek is being dispatched.
            markServerPlaybackCommand();
            const appliedLocally = applyPlaybackSeek({ video: original.playingNow, youtubePlayer: player, seconds });
            const commandId = markLocalPlaybackCommand(kind, seconds, appliedLocally);
            clearPlaybackBroadcastSuppression();
            useYouTubeStore.setState({
                room: {
                    ...original,
                    currentTime: seconds,
                    isPlaying: kind === 'replay' || original.isPlaying,
                },
            });
            if (kind === 'replay') {
                if (appliedLocally && isTikTokPhotoPost({ video: original.playingNow })) {
                    syncTikTokPhotoIndex({ video: original.playingNow, index: 0 });
                }
                applyPlaybackIntent({
                    video: original.playingNow,
                    youtubePlayer: player,
                    isPlaying: true,
                });
            }
            if (!(await ensureRoomReady())) {
                cancelDeferredPlaybackCommand(commandId);
                return;
            }
            const current = useYouTubeStore.getState().room;
            if (
                !current ||
                current.id !== original.id ||
                current.creatorId !== original.creatorId ||
                current.playingNow?.id !== original.playingNow.id ||
                (current.playbackEpoch ?? 0) !== (original.playbackEpoch ?? 0)
            ) {
                cancelDeferredPlaybackCommand(commandId);
                return;
            }
            const pending = markPlaybackCommandSent(commandId);
            if (!pending) return;
            const playbackEpoch = current.playbackEpoch ?? 0;
            const reconcileUnconfirmed = () => {
                if (!isPlaybackCommandAwaitingEcho(commandId)) return;
                toast({ title: t('toast.playbackCommandUnconfirmed'), variant: 'warning' });
                useWebSocketStore.getState().forceReconnect();
            };
            if (pending.priorReplayId && ensureConnectedAndSend({
                type: 'replay', commandId: pending.priorReplayId, playbackEpoch,
            }) === '') {
                reconcileUnconfirmed();
                return;
            }
            const sent = ensureConnectedAndSend(
                kind === 'seek'
                    ? { type: 'seek', time: seconds, commandId, playbackEpoch }
                    : { type: 'replay', commandId, playbackEpoch },
            );
            if (sent === '') reconcileUnconfirmed();
            else if (sent) setTimeout(reconcileUnconfirmed, 5000);
        },
        [ensureRoomReady, ensureConnectedAndSend, t],
    );

    const handlePlayVideoNow = useCallback(
        async (video: YouTubeVideo) => {
            if (isCurrentlyPlaying(useYouTubeStore.getState().room, video.id)) {
                await runLocalPlaybackCommand('replay', 0);
                return;
            }
            if (!(await ensureRoomReady())) return;
            if (isCurrentlyPlaying(useYouTubeStore.getState().room, video.id)) {
                await runLocalPlaybackCommand('replay', 0);
                return;
            }
            ensureConnectedAndSend({ type: 'playNow', video });
            toast({
                title: t('toast.playNowHandler'),
                description: truncateVideoTitle(video.title),
                variant: 'info',
                duration: ACTION_FEEDBACK_DURATION_MS,
            });
        },
        [ensureConnectedAndSend, ensureRoomReady, runLocalPlaybackCommand, t],
    );

    const handleReplayVideo = useCallback(
        () => runLocalPlaybackCommand('replay', 0),
        [runLocalPlaybackCommand],
    );

    const handleSeekToSeconds = useCallback(
        async (seconds: number) => {
            const clamped = clampSeekSeconds(seconds);
            if (clamped === null) {
                return;
            }

            await runLocalPlaybackCommand('seek', clamped);
        },
        [clampSeekSeconds, runLocalPlaybackCommand],
    );

    const handleTikTokPhotoNavigate = useCallback(
        async (delta: -1 | 1) => {
            if (!(await ensureRoomReady())) {
                return;
            }

            const { room } = useYouTubeStore.getState();
            const playing = room?.playingNow;
            if (!playing) {
                return;
            }

            const current = room.tiktokPhotoIndex ?? 0;
            const next = current + delta;
            if (next < 0) {
                return;
            }

            const maxIndex = getTikTokPhotoMaxIndex({
                video: playing,
                roomMaxIndex: room.tiktokPhotoMaxIndex ?? 0,
            });
            if (maxIndex > 0 && next > maxIndex) {
                return;
            }

            useYouTubeStore.setState((state) => ({
                room: state.room ? { ...state.room, tiktokPhotoIndex: next } : null,
            }));

            ensureConnectedAndSend({
                type: 'tiktokNavigatePhoto',
                index: next,
                videoId: playing.id,
            });
        },
        [ensureRoomReady, ensureConnectedAndSend],
    );

    const handleSeekRelative = useCallback(
        (deltaSeconds: number) => {
            const base = getSeekBaseSeconds();
            const clamped = clampSeekSeconds(base + deltaSeconds);
            if (clamped === null) {
                return;
            }

            void runLocalPlaybackCommand('seek', clamped);
        },
        [clampSeekSeconds, getSeekBaseSeconds, runLocalPlaybackCommand],
    );

    const handleMoveVideoToTop = useCallback(
        async (video: YouTubeVideo) => {
            if (!(await ensureRoomReady())) return;
            ensureConnectedAndSend({ type: 'moveToTop', videoId: video.id });
            toast({
                title: t('toast.moveVideoToTopHandler'),
                description: truncateVideoTitle(video.title),
                duration: ACTION_FEEDBACK_DURATION_MS,
            });
        },
        [ensureRoomReady, ensureConnectedAndSend, t],
    );

    const handleShuffleQueue = useCallback(async () => {
        if (!(await ensureRoomReady())) return;
        ensureConnectedAndSend({ type: 'shuffleQueue' });
        toast({
            title: t('toast.shuffleQueueHandler'),
            variant: 'info',
            duration: ACTION_FEEDBACK_DURATION_MS,
        });
    }, [ensureRoomReady, ensureConnectedAndSend, t]);

    const handleClearQueue = useCallback(async () => {
        if (!(await ensureRoomReady())) return;
        ensureConnectedAndSend({ type: 'clearQueue' });
        toast({
            title: t('toast.clearQueueHandler'),
            duration: ACTION_FEEDBACK_DURATION_MS,
        });
    }, [ensureRoomReady, ensureConnectedAndSend, t]);

    const handleClearHistory = useCallback(async () => {
        if (!(await ensureRoomReady())) return;
        ensureConnectedAndSend({ type: 'clearHistory' });
        toast({
            title: t('toast.clearHistoryHandler'),
            duration: ACTION_FEEDBACK_DURATION_MS,
        });
    }, [ensureRoomReady, ensureConnectedAndSend, t]);

    const handleAddVideoAndMoveToTop = useCallback(
        async (video: YouTubeVideo) => {
            const cooldownKey = `add-top:${video.id}`;
            if (isActionCoolingDown(cooldownKey)) return;
            if (!(await ensureRoomReady())) return;

            markActionCooldown(cooldownKey);
            ensureConnectedAndSend({ type: 'addVideoAndMoveToTop', video });
            toast({
                title: t('toast.addVideoAndMoveToTopHandler'),
                description: truncateVideoTitle(video.title),
                duration: ACTION_FEEDBACK_DURATION_MS,
            });
        },
        [ensureRoomReady, ensureConnectedAndSend, t, isActionCoolingDown, markActionCooldown],
    );

    const handleAddVideos = useCallback(
        async (videos: YouTubeVideo[]) => {
            if (videos.length === 0) return;
            if (!(await ensureRoomReady())) return;

            const currentRoom = useYouTubeStore.getState().room;
            const freshIds = videos
                .filter((video) => !isVideoInRoom(currentRoom, video.id))
                .map((video) => video.id);
            if (freshIds.length === 0) {
                toast({
                    title: t('toast.alreadyInQueue'),
                    description: t('toast.alreadyInQueueDescription'),
                    variant: 'warning',
                });
                return;
            }

            registerPendingQueueAdd({
                videoIds: freshIds,
                title: t('toast.addVideosHandler'),
                variant: 'success',
                duration: ACTION_FEEDBACK_DURATION_MS,
            });
            ensureConnectedAndSend({ type: 'addVideos', videos });
        },
        [ensureRoomReady, ensureConnectedAndSend, t],
    );

    const handleImportPlaylist = useCallback(
        async (playlistUrlOrId: string) => {
            if (!(await ensureRoomReady())) return;
            ensureConnectedAndSend({ type: 'importPlaylist', playlistUrlOrId });
            toast({
                title: t('toast.importPlaylistHandler'),
                variant: 'info',
                duration: ACTION_FEEDBACK_DURATION_MS,
            });
        },
        [ensureRoomReady, ensureConnectedAndSend, t],
    );

    return {
        handlePlayerPlay,
        handlePlayerPause,
        handleReplayVideo,
        handleSeekToSeconds,
        handleSeekRelative,
        handleTikTokPhotoNavigate,
        handlePlayVideoNow,
        handleAddVideoToQueue,
        handlePlayNextVideo,
        handleRemoveVideoFromQueue,
        handleSetVideoVolume,
        handleMoveVideoToTop,
        handleShuffleQueue,
        handleClearQueue,
        handleClearHistory,
        handleAddVideoAndMoveToTop,
        handleAddVideos,
        handleImportPlaylist,
    };
};
