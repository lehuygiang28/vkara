import { v4 as uuid } from 'uuid';
import { createSeekSettlement } from '@/lib/seek-settlement';
import {
    cancelPlaybackIntent,
    queuePlaybackIntent,
    transitionPlaybackCommand,
    type PendingPlaybackIntent,
    type PlaybackIntent,
} from '@/lib/playback-transition';

/** >1080p (1440p/4K when available); YouTube may downgrade based on bandwidth. */
export const PREFERRED_PLAYBACK_QUALITY: YT.SuggestedVideoQuality = 'highres';

/** True when the IFrame API player still has a live iframe (store can hold stale refs after unmount). */
export function isYoutubePlayerUsable(player: YT.Player | null | undefined): player is YT.Player {
    if (!player) {
        return false;
    }

    if (typeof player.getIframe !== 'function') {
        return true;
    }

    try {
        const iframe = player.getIframe();
        return (
            iframe != null && (typeof document === 'undefined' || document.body.contains(iframe))
        );
    } catch {
        return false;
    }
}

/** Request highest quality so YouTube can auto-adjust downward. */
export function applyPreferredPlaybackQuality(player: YT.Player): void {
    if (!isYoutubePlayerUsable(player)) {
        return;
    }
    if (typeof player.setPlaybackQuality !== 'function') {
        return;
    }

    const levels = player.getAvailableQualityLevels?.() ?? [];
    if (levels.length === 0 || levels.includes(PREFERRED_PLAYBACK_QUALITY)) {
        player.setPlaybackQuality(PREFERRED_PLAYBACK_QUALITY);
        return;
    }

    if (levels.includes('hd1080')) {
        player.setPlaybackQuality('hd1080');
        return;
    }

    player.setPlaybackQuality(PREFERRED_PLAYBACK_QUALITY);
}

/** Embed is playing or loading — not a settled pause. */
export function isYoutubeActivelyPlaying(state: number): boolean {
    return state === YT.PlayerState.PLAYING || state === YT.PlayerState.BUFFERING;
}

export function isYoutubeExplicitlyPaused(state: number): boolean {
    return state === YT.PlayerState.PAUSED;
}

/** Only PLAYING / PAUSED reflect settled user or remote intent (not BUFFERING / CUED). */
export function isYoutubePlaybackIntentState(state: number): boolean {
    return state === YT.PlayerState.PLAYING || state === YT.PlayerState.PAUSED;
}

let pendingCommand: PendingPlaybackIntent | null = null;
let localCommandParticipant: string | null = null;
let localCommandPrefix: string | undefined;
let localCommandSequence = 0;
let suppressPlaybackBroadcast = false;
let settlingPlayer: YT.Player | null = null;
const seekSettlement = createSeekSettlement();

export function acceptsYoutubePosition(player: YT.Player | null, seconds: number): boolean {
    return player !== settlingPlayer || seekSettlement.accepts(seconds);
}

/** Suppress position reports during player updates driven by a playback command. */
export function markServerPlaybackCommand(): void {
    suppressPlaybackBroadcast = true;
}

export function clearPlaybackBroadcastSuppression(): void {
    suppressPlaybackBroadcast = false;
}

export function hasPendingPlaybackCommand(): boolean {
    return pendingCommand !== null;
}

export function getPendingAppliedReplayId(): string | undefined {
    return pendingCommand?.status === 'cancelled' ? undefined : pendingCommand?.appliedReplayId;
}

export function isPlaybackCommandAwaitingEcho(id: string): boolean {
    return pendingCommand?.id === id && pendingCommand.status === 'sent';
}

export function shouldSuppressPlaybackBroadcast(): boolean {
    return suppressPlaybackBroadcast || hasPendingPlaybackCommand();
}

export function readPlaybackIntent(): PlaybackIntent {
    return { pending: pendingCommand, localPrefix: localCommandPrefix };
}

export function setPendingPlaybackIntent(pending: PlaybackIntent['pending']): void {
    pendingCommand = pending;
}

export function receivePlaybackCommand(input: Omit<Parameters<typeof transitionPlaybackCommand>[0], 'intent'>) {
    const decision = transitionPlaybackCommand({ ...input, intent: readPlaybackIntent() });
    if (decision) pendingCommand = decision.pending;
    return decision;
}

export function nextPlaybackCommandId(participantId: string | null): string {
    if (localCommandParticipant !== participantId) {
        localCommandParticipant = participantId;
        localCommandPrefix = undefined;
        localCommandSequence = 0;
    }
    localCommandPrefix ??= `${uuid()}:`;
    return `${localCommandPrefix}${++localCommandSequence}`;
}

export function markLocalPlaybackCommand(kind: PendingPlaybackIntent['kind'], seconds: number, appliedLocally: boolean, participantId: string | null = null): string {
    const id = nextPlaybackCommandId(participantId);
    pendingCommand = queuePlaybackIntent(pendingCommand, { id, kind, seconds, appliedLocally });
    return id;
}

export function markPlaybackCommandSent(id: string): PendingPlaybackIntent | null {
    if (pendingCommand?.id !== id || pendingCommand.status !== 'waiting-session') return null;
    pendingCommand = { ...pendingCommand, status: 'sent' };
    return pendingCommand;
}

export function cancelDeferredPlaybackCommand(id: string): void {
    pendingCommand = cancelPlaybackIntent(pendingCommand, id);
}

export function markPlaybackTrackChange(): void {
    pendingCommand = null;
    settlingPlayer = null;
    seekSettlement.clear();
    clearPlaybackBroadcastSuppression();
}

/** Seek the embed immediately when this client initiated the seek. */
export function applySeekToPlayer(player: YT.Player, targetSeconds: number): boolean {
    if (!isYoutubePlayerUsable(player)) {
        return false;
    }
    const target = Math.max(0, Math.floor(targetSeconds));
    settlingPlayer = player;
    seekSettlement.start(target, player.getCurrentTime?.() ?? target);
    player.seekTo(target, true);
    return true;
}

export function resetPlaybackSyncForTests(): void {
    markPlaybackTrackChange();
    localCommandParticipant = null;
    localCommandPrefix = undefined;
    localCommandSequence = 0;
}

/**
 * Load a new track on the existing embed without remounting the iframe.
 * react-youtube resets (destroy + recreate) when `videoId` prop changes — that
 * leaves the store pointing at a destroyed player while UI state says "playing".
 */
export function loadTrackOnPlayer(player: YT.Player, videoId: string, shouldPlay: boolean): void {
    if (!isYoutubePlayerUsable(player)) {
        return;
    }
    settlingPlayer = null;
    seekSettlement.clear();
    markServerPlaybackCommand();
    if (shouldPlay) {
        player.loadVideoById(videoId);
        return;
    }
    player.cueVideoById(videoId);
}

/** Align the YouTube iframe with room `isPlaying` (marks server echo to avoid WS feedback). */
export function applyRoomPlaybackToPlayer(player: YT.Player, shouldPlay: boolean): void {
    if (!isYoutubePlayerUsable(player)) {
        return;
    }

    const playerState = player.getPlayerState();

    if (shouldPlay) {
        if (playerState === undefined || !isYoutubeActivelyPlaying(playerState)) {
            markServerPlaybackCommand();
            player.playVideo();
        }
        return;
    }

    if (playerState === undefined || !isYoutubeExplicitlyPaused(playerState)) {
        markServerPlaybackCommand();
        player.pauseVideo();
    }
}

/** Read whether the embed is actively playing (includes buffering). */
export function isPlayerActuallyPlaying(player: YT.Player): boolean {
    if (!isYoutubePlayerUsable(player)) {
        return false;
    }
    const state = player.getPlayerState();
    return state !== undefined && isYoutubeActivelyPlaying(state);
}
