import { v4 as uuid } from 'uuid';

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

let pendingCommand: {
    id: string;
    appliedLocally: boolean;
    status: 'waiting-session' | 'sent' | 'rejoined';
} | null = null;
let localCommandPrefix: string | undefined;
let localCommandSequence = 0;
let suppressPlaybackBroadcast = false;

/** Suppress position reports during player updates driven by a playback command. */
export function markServerPlaybackCommand(): void {
    suppressPlaybackBroadcast = true;
}

export function clearPlaybackBroadcastSuppression(): void {
    suppressPlaybackBroadcast = false;
}

export function hasPendingPlaybackCommand(): boolean {
    return pendingCommand !== null && pendingCommand.status !== 'rejoined';
}

export function shouldSuppressPlaybackBroadcast(): boolean {
    return suppressPlaybackBroadcast || hasPendingPlaybackCommand();
}

export function receivePlaybackCommand(
    commandId: string | undefined,
    { legacyLocalEcho = false, preserveDeferred = false, preservePending = false } = {},
): 'apply' | 'acknowledged' | 'superseded' {
    const localEcho = commandId
        ? localCommandPrefix !== undefined && commandId.startsWith(localCommandPrefix)
        : legacyLocalEcho;
    if (localEcho) {
        if (commandId && pendingCommand?.id !== commandId) return 'superseded';
        const appliedLocally = pendingCommand?.appliedLocally ?? true;
        pendingCommand = null;
        return appliedLocally ? 'acknowledged' : 'apply';
    }
    if ((preserveDeferred && pendingCommand?.status === 'waiting-session') ||
        (preservePending && hasPendingPlaybackCommand())) {
        return 'superseded';
    }
    if (pendingCommand) pendingCommand.appliedLocally = false;
    return 'apply';
}

export function acknowledgeStalePlaybackCommand(commandId: string): void {
    if (pendingCommand?.id === commandId) pendingCommand = null;
}

export function markLocalPlaybackCommand(): string {
    localCommandPrefix ??= `${uuid()}:`;
    const id = `${localCommandPrefix}${++localCommandSequence}`;
    pendingCommand = { id, appliedLocally: true, status: 'waiting-session' };
    return id;
}

export function markPlaybackCommandSent(id: string): boolean {
    if (pendingCommand?.id !== id) return false;
    pendingCommand.status = 'sent';
    return true;
}

export function cancelDeferredPlaybackCommand(id = pendingCommand?.id): void {
    if (pendingCommand?.status === 'waiting-session' && pendingCommand.id === id) pendingCommand = null;
}

export function finishPlaybackRejoin(): void {
    if (pendingCommand?.status === 'sent') pendingCommand.status = 'rejoined';
    clearPlaybackBroadcastSuppression();
}

export function markPlaybackTrackChange(): void {
    pendingCommand = null;
    clearPlaybackBroadcastSuppression();
}

/** Seek the embed immediately when this client initiated the seek. */
export function applySeekToPlayer(player: YT.Player, targetSeconds: number): void {
    if (!isYoutubePlayerUsable(player)) {
        return;
    }
    player.seekTo(Math.max(0, Math.floor(targetSeconds)), true);
}

export function resetPlaybackSyncForTests(): void {
    markPlaybackTrackChange();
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
    markPlaybackTrackChange();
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
