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

let seekGeneration = 0;
let pendingUserSeek: { target: number; appliedLocally: boolean } | null = null;
let suppressPlaybackBroadcast = false;

/** Block TV position sync while a local play/pause/seek has not been acknowledged yet. */
export function markServerPlaybackCommand(): void {
    suppressPlaybackBroadcast = true;
}

export function clearPlaybackBroadcastSuppression(): void {
    suppressPlaybackBroadcast = false;
}

export function shouldSuppressPlaybackBroadcast(): boolean {
    return suppressPlaybackBroadcast || pendingUserSeek !== null;
}

export function receivePlaybackSeek(
    seconds: number,
    source: 'local' | 'remote' | 'replay',
): 'apply' | 'acknowledged' | 'superseded' {
    if (pendingUserSeek === null) {
        return 'apply';
    }
    if (source === 'remote' || (source === 'replay' && pendingUserSeek.target !== seconds)) {
        pendingUserSeek.appliedLocally = false;
        return 'apply';
    }
    if (pendingUserSeek.target !== seconds) {
        return 'superseded';
    }
    const { appliedLocally } = pendingUserSeek;
    pendingUserSeek = null;
    clearPlaybackBroadcastSuppression();
    return appliedLocally ? 'acknowledged' : 'apply';
}

export function markUserSeekTarget(seconds: number): number {
    seekGeneration += 1;
    suppressPlaybackBroadcast = true;
    pendingUserSeek = { target: seconds, appliedLocally: true };
    return seekGeneration;
}

export function markPlaybackTrackChange(): void {
    pendingUserSeek = null;
    clearPlaybackBroadcastSuppression();
}

export function getCurrentSeekGeneration(): number {
    return seekGeneration;
}

/** Seek the embed immediately when this client initiated the seek. */
export function applySeekToPlayer(player: YT.Player, targetSeconds: number): void {
    if (!isYoutubePlayerUsable(player)) {
        return;
    }
    player.seekTo(Math.max(0, Math.floor(targetSeconds)), true);
}

export function resetPlaybackSyncForTests(): void {
    seekGeneration = 0;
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
