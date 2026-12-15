import { observePlayback, type RawClientMessage, type Room } from '@vkara/room';

import {
    acceptsTikTokPosition,
    applyRoomPlaybackToTikTok,
    captureTikTokPausePosition,
    getTikTokEmbedIsPaused,
    getTikTokPlayerIdentity,
    isTikTokPlayerReady,
} from '@/lib/tiktok-playback-sync';
import { getPendingAppliedReplayId, hasPendingPlaybackCommand, markServerPlaybackCommand } from '@/lib/youtube-playback-sync';
import { useYouTubeStore } from '@/store/youtubeStore';

/** Wait for iframe to settle after rapid tab hide/show before resuming. */
const VISIBILITY_RESUME_DELAY_MS = 150;

export function isPlayerPageHidden(): boolean {
    return typeof document !== 'undefined' && document.visibilityState !== 'visible';
}

/** Set when tab-hidden auto-pause should resume once the player page is visible again. */
let backgroundResumeVideoId: string | null = null;

let pendingVisibilityResumeTimer: ReturnType<typeof setTimeout> | null = null;
let pendingVisibilityResumeVideoId: string | null = null;

export function clearTikTokBackgroundResumeIntent(): void {
    backgroundResumeVideoId = null;
}

export function getTikTokBackgroundResumeVideoIdForTests(): string | null {
    return backgroundResumeVideoId;
}

export function clearPendingTikTokVisibilityResumeForTests(): void {
    if (pendingVisibilityResumeTimer != null) {
        clearTimeout(pendingVisibilityResumeTimer);
        pendingVisibilityResumeTimer = null;
    }
    pendingVisibilityResumeVideoId = null;
}

function markBackgroundResume(videoId: string): void {
    backgroundResumeVideoId = videoId;
}

function clearPendingVisibilityResumeTimer(): void {
    if (pendingVisibilityResumeTimer != null) {
        clearTimeout(pendingVisibilityResumeTimer);
        pendingVisibilityResumeTimer = null;
    }
}

/** Snap embed time, pause room locally, and broadcast position + pause (once). */
export function broadcastTikTokPauseToRoom({
    videoId,
    ensureConnectedAndSend,
    anchorSeconds,
    resumeWhenVisible = false,
}: {
    videoId: string;
    ensureConnectedAndSend: (message: RawClientMessage) => void;
    anchorSeconds?: number;
    /** Remember to auto-play when the TV tab becomes visible again (tab-hidden pause only). */
    resumeWhenVisible?: boolean;
}): number {
    const { room, playbackCommandSeen } = useYouTubeStore.getState();
    if (
        room?.playingNow?.id !== videoId || hasPendingPlaybackCommand() ||
        (room.latestPlaybackCommand && room.latestPlaybackCommand.commandId !== playbackCommandSeen?.commandId)
    ) {
        return anchorSeconds ?? room?.currentTime ?? 0;
    }
    const acceptsPosition = acceptsTikTokPosition();
    const seconds = acceptsPosition ? (anchorSeconds ?? captureTikTokPausePosition()) : room.currentTime;

    if (resumeWhenVisible) {
        markBackgroundResume(videoId);
    }

    if (!room.isPlaying) return seconds;

    const observation = observePlayback(room);
    markServerPlaybackCommand();
    useYouTubeStore.setState((state) => ({
        room: state.room
            ? {
                  ...state.room,
                  isPlaying: false,
                  currentTime: seconds,
              }
            : null,
    }));
    if (acceptsPosition) ensureConnectedAndSend({
        type: 'syncPlaybackPosition',
        time: seconds,
        videoId,
        force: true,
        observation,
    });
    ensureConnectedAndSend({ type: 'pause', observation });
    return seconds;
}

type ActiveRoom = Omit<Room, 'clients'>;
type PendingEmbedPause = {
    room: ActiveRoom;
    playerIdentity: number;
    seenCommandId: string | undefined;
    localReplayId: string | undefined;
    resumeWhenVisible: boolean;
};

let pendingEmbedPause: PendingEmbedPause | undefined;

function matchesEmbedPause(pause: PendingEmbedPause, room: ActiveRoom | null): room is ActiveRoom {
    if (!getTikTokEmbedIsPaused() || pause.playerIdentity !== getTikTokPlayerIdentity() ||
        room?.id !== pause.room.id || room.creatorId !== pause.room.creatorId ||
        (room.playbackEpoch ?? 0) !== (pause.room.playbackEpoch ?? 0) ||
        room.playingNow?.id !== pause.room.playingNow?.id) return false;
    const pendingReplayId = getPendingAppliedReplayId();
    if (pendingReplayId !== undefined && pendingReplayId !== pause.localReplayId) return false;
    const command = room.latestPlaybackCommand;
    return command?.kind !== 'replay' || command.commandId === pause.seenCommandId || command.commandId === pause.localReplayId;
}

export function hasPendingTikTokEmbedPause(room: ActiveRoom | null): boolean {
    return pendingEmbedPause !== undefined && matchesEmbedPause(pendingEmbedPause, room);
}

export function reconcileTikTokEmbedPause(options: Parameters<typeof broadcastTikTokPauseToRoom>[0]): () => void {
    const initial = useYouTubeStore.getState();
    if (initial.room?.playingNow?.id !== options.videoId) return () => {};
    if (!hasPendingPlaybackCommand() &&
        (!initial.room.latestPlaybackCommand || initial.room.latestPlaybackCommand.commandId === initial.playbackCommandSeen?.commandId)) {
        broadcastTikTokPauseToRoom(options);
        return () => {};
    }
    const pause: PendingEmbedPause = {
        room: initial.room,
        playerIdentity: getTikTokPlayerIdentity(),
        seenCommandId: initial.playbackCommandSeen?.commandId,
        localReplayId: getPendingAppliedReplayId(),
        resumeWhenVisible: options.resumeWhenVisible === true,
    };
    pendingEmbedPause = pause;
    const unsubscribe = useYouTubeStore.subscribe(reconcile);

    function reconcile({ room, playbackCommandSeen }: ReturnType<typeof useYouTubeStore.getState>) {
        if (pendingEmbedPause !== pause || !matchesEmbedPause(pause, room)) return cancel();
        if (hasPendingPlaybackCommand() || (room.latestPlaybackCommand &&
            room.latestPlaybackCommand.commandId !== playbackCommandSeen?.commandId)) return;
        cancel();
        broadcastTikTokPauseToRoom(options);
        if (pause.resumeWhenVisible) resumeTikTokAfterBackgroundIfNeeded(options);
    }

    function cancel() {
        if (pendingEmbedPause === pause) pendingEmbedPause = undefined;
        unsubscribe();
    }
    return cancel;
}

/** Remote (or host) requested play while the TV tab is hidden — TikTok cannot start. */
export function rejectTikTokPlayWhileHidden({
    videoId,
    ensureConnectedAndSend,
}: {
    videoId: string;
    ensureConnectedAndSend: (message: RawClientMessage) => void;
}): boolean {
    if (!isPlayerPageHidden()) {
        return false;
    }
    const { room } = useYouTubeStore.getState();
    if (!room?.isPlaying) {
        return false;
    }
    broadcastTikTokPauseToRoom({
        videoId,
        ensureConnectedAndSend,
        resumeWhenVisible: true,
    });
    return true;
}

function performTikTokVisibilityResume({
    videoId,
    ensureConnectedAndSend,
}: {
    videoId: string;
    ensureConnectedAndSend: (message: RawClientMessage) => void;
}): void {
    if (isPlayerPageHidden()) {
        return;
    }

    const room = useYouTubeStore.getState().room;
    if (!room || room.playingNow?.id !== videoId) {
        return;
    }

    const hasBackgroundIntent = backgroundResumeVideoId === videoId;
    const embedDrifted = room.isPlaying && getTikTokEmbedIsPaused() && !hasPendingTikTokEmbedPause(room);

    if (!hasBackgroundIntent && !embedDrifted) {
        return;
    }

    clearTikTokBackgroundResumeIntent();
    markServerPlaybackCommand();

    if (!room.isPlaying) {
        useYouTubeStore.setState((state) => ({
            room: state.room ? { ...state.room, isPlaying: true } : null,
        }));
    }

    if (isTikTokPlayerReady()) {
        applyRoomPlaybackToTikTok(true);
    }

    ensureConnectedAndSend({ type: 'play' });
}

function scheduleTikTokVisibilityResume({
    videoId,
    ensureConnectedAndSend,
}: {
    videoId: string;
    ensureConnectedAndSend: (message: RawClientMessage) => void;
}): void {
    if (isPlayerPageHidden()) {
        clearPendingVisibilityResumeTimer();
        pendingVisibilityResumeVideoId = null;
        return;
    }

    pendingVisibilityResumeVideoId = videoId;
    clearPendingVisibilityResumeTimer();
    pendingVisibilityResumeTimer = setTimeout(() => {
        pendingVisibilityResumeTimer = null;
        const targetVideoId = pendingVisibilityResumeVideoId;
        pendingVisibilityResumeVideoId = null;
        if (!targetVideoId) {
            return;
        }
        performTikTokVisibilityResume({
            videoId: targetVideoId,
            ensureConnectedAndSend,
        });
    }, VISIBILITY_RESUME_DELAY_MS);
}

/** TV host: resume TikTok after a tab-hidden pause once the page is visible again. */
export function resumeTikTokAfterBackgroundIfNeeded({
    videoId,
    ensureConnectedAndSend,
}: {
    videoId: string;
    ensureConnectedAndSend: (message: RawClientMessage) => void;
}): boolean {
    if (isPlayerPageHidden()) {
        return false;
    }

    const room = useYouTubeStore.getState().room;
    const shouldSchedule =
        backgroundResumeVideoId === videoId ||
        (room?.playingNow?.id === videoId && room.isPlaying && getTikTokEmbedIsPaused() && !hasPendingTikTokEmbedPause(room));

    if (!shouldSchedule) {
        return false;
    }

    scheduleTikTokVisibilityResume({ videoId, ensureConnectedAndSend });
    return true;
}

export function subscribeTikTokVisibilityPlayback({
    videoId,
    ensureConnectedAndSend,
}: {
    videoId: string;
    ensureConnectedAndSend: (message: RawClientMessage) => void;
}): () => void {
    if (typeof document === 'undefined') {
        return () => {};
    }

    const onVisibilityChange = () => {
        if (document.visibilityState !== 'visible') {
            clearPendingVisibilityResumeTimer();
            pendingVisibilityResumeVideoId = null;
            return;
        }
        resumeTikTokAfterBackgroundIfNeeded({ videoId, ensureConnectedAndSend });
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pageshow', onVisibilityChange);

    return () => {
        clearPendingVisibilityResumeTimer();
        pendingVisibilityResumeVideoId = null;
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('pageshow', onVisibilityChange);
    };
}
