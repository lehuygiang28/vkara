export const YT_STATE = { ENDED: 0, PLAYING: 1 } as const;
export const IDLE_SKIP_ERROR_CODES = new Set([2, 5, 100, 101, 150]);

export type IdlePlayerLike = {
    mute(): void;
    unMute(): void;
    isMuted?(): boolean;
    stopVideo(): void;
    playVideoAt(index: number): void;
    nextVideo(): void;
    getPlaylist(): string[] | null | undefined;
    getPlaylistIndex(): number;
    getIframe?(): HTMLIFrameElement | null | undefined;
};

export function createIdlePlaylistController({ onFailure, onPlaying }: {
    onFailure: () => void;
    onPlaying?: () => void;
}) {
    let player: IdlePlayerLike | undefined;
    let consecutiveErrors = 0;
    let failed = false;
    let disposed = false;
    let desiredMuted = true;
    let pendingUnmute = false;
    let hasPlayed = false;

    function attemptUnmute(readyPlayer: IdlePlayerLike) {
        try {
            readyPlayer.unMute();
            pendingUnmute = readyPlayer.isMuted?.() === true;
        } catch {
            pendingUnmute = true;
        }
    }

    function shouldRetryOnPlaying(readyPlayer: IdlePlayerLike): boolean {
        if (pendingUnmute) return true;
        try {
            return readyPlayer.isMuted?.() === true;
        } catch {
            return true;
        }
    }

    return {
        setMuted(muted: boolean): void {
            if (disposed || failed) return;
            desiredMuted = muted;
            if (muted) {
                pendingUnmute = false;
                player?.mute();
            } else if (player) {
                attemptUnmute(player);
            }
        },
        retryUnmute(): void {
            if (!disposed && !failed && pendingUnmute && !desiredMuted && player) attemptUnmute(player);
        },
        isUnmutePending(): boolean {
            return !disposed && !failed && pendingUnmute;
        },
        onReady(readyPlayer: IdlePlayerLike): void {
            if (disposed || failed) return;

            player = readyPlayer;
            player.mute();
            if (!desiredMuted) attemptUnmute(player);
            const iframe = player.getIframe?.();
            if (iframe) iframe.tabIndex = -1;
        },
        onStateChange(state: number): void {
            if (disposed || failed) return;

            if (state === YT_STATE.PLAYING) {
                consecutiveErrors = 0;
                if (player && !hasPlayed) {
                    hasPlayed = true;
                    if (!desiredMuted && shouldRetryOnPlaying(player)) attemptUnmute(player);
                }
                onPlaying?.();
            } else if (state === YT_STATE.ENDED && player) {
                const length = player.getPlaylist()?.length ?? 0;
                if (length > 0 && player.getPlaylistIndex() >= length - 1) player.playVideoAt(0);
            }
        },
        onError(code: number): void {
            if (disposed || failed || !IDLE_SKIP_ERROR_CODES.has(code)) return;

            const length = player?.getPlaylist()?.length ?? 0;
            consecutiveErrors++;
            if (!player || consecutiveErrors >= length) {
                failed = true;
                onFailure();
            } else if (player.getPlaylistIndex() >= length - 1) {
                player.playVideoAt(0);
            } else {
                player.nextVideo();
            }
        },
        dispose(): void {
            if (disposed) return;
            disposed = true;

            // react-youtube owns destruction on unmount; a second destroy can reject.
            try {
                player?.stopVideo();
            } catch {
                // The player may already be unavailable.
            }
            try {
                const iframe = player?.getIframe?.();
                if (iframe) iframe.src = 'about:blank';
            } catch {
                // The iframe may already be gone.
            }
            player = undefined;
        },
    };
}
