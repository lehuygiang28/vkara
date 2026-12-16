import {
    createIdleOrder,
    DEFAULT_IDLE_START_SECONDS,
    idleStartSeconds,
    type Rng,
} from './idle-playlist-order';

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
    getDuration?(): number;
    seekTo?(seconds: number, allowSeekAhead: boolean): void;
    getIframe?(): HTMLIFrameElement | null | undefined;
};

export function createIdlePlaylistController({
    onFailure,
    onPlaying,
    shuffle = true,
    startAtSeconds = DEFAULT_IDLE_START_SECONDS,
    rng,
}: {
    onFailure: () => void;
    onPlaying?: () => void;
    shuffle?: boolean;
    startAtSeconds?: number;
    rng?: Rng;
}) {
    let player: IdlePlayerLike | undefined;
    let consecutiveErrors = 0;
    /** Playlist indexes that errored since the last PLAYING. */
    const failedIndexes = new Set<number>();
    let failed = false;
    let disposed = false;
    let desiredMuted = true;
    let pendingUnmute = false;
    let hasPlayed = false;

    const order = createIdleOrder({ shuffle, rng });
    let started = false;
    let seekDone = true;
    let expectedIndex: number | undefined;

    function playlistLength(): number {
        return player?.getPlaylist()?.length ?? 0;
    }

    /** Build the order once the playlist is known; returns true when it was just built. */
    function ensureOrder(): boolean {
        const length = playlistLength();
        if (length <= 0) return false;
        return order.sync(length);
    }

    function playIndex(index: number | undefined) {
        if (!player || index === undefined) return;
        expectedIndex = index;
        seekDone = false;
        player.playVideoAt(index);
    }

    /** First PLAYING of the mount: jump to the first item of the shuffled order. */
    function startOrder(readyPlayer: IdlePlayerLike) {
        started = true;
        if (!ensureOrder()) {
            started = false;
            return;
        }
        const first = order.current();
        const index = readyPlayer.getPlaylistIndex();
        if (shuffle && first !== undefined && first !== index) {
            playIndex(first);
        } else {
            order.syncIndex(index);
            expectedIndex = index;
            seekDone = false;
        }
    }

    function applyStart(readyPlayer: IdlePlayerLike) {
        if (seekDone) return;
        const index = readyPlayer.getPlaylistIndex();
        if (expectedIndex !== undefined && index !== expectedIndex) return;
        let duration: number | undefined;
        try {
            duration = readyPlayer.getDuration?.();
        } catch {
            duration = undefined;
        }
        seekDone = true;
        const seconds = idleStartSeconds(duration, startAtSeconds);
        if (seconds <= 0) return;
        try {
            readyPlayer.seekTo?.(seconds, true);
        } catch {
        }
    }

    /** @param skipFailed after an error, never land on an index that already failed since the last PLAYING. */
    function advance(skipFailed = false) {
        if (!player) return;
        ensureOrder();
        const index = player.getPlaylistIndex();
        if (index >= 0) order.syncIndex(index);
        let next = order.advance();
        if (skipFailed) {
            // A pass holds each index once, so a few passes always reach an unfailed index if one exists.
            for (let step = 0; step < order.length() * 3 && next !== undefined && failedIndexes.has(next); step++) {
                next = order.advance();
            }
        }
        playIndex(next);
    }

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
            if (disposed || failed || !player) return;

            if (state === YT_STATE.PLAYING) {
                consecutiveErrors = 0;
                failedIndexes.clear();
                if (!hasPlayed) {
                    hasPlayed = true;
                    if (!desiredMuted && shouldRetryOnPlaying(player)) attemptUnmute(player);
                }
                if (!started) startOrder(player);
                else if (expectedIndex !== undefined && player.getPlaylistIndex() === expectedIndex) {
                    order.markPlayed(expectedIndex);
                }
                if (started) {
                    order.markPlayed(player.getPlaylistIndex());
                    applyStart(player);
                }
                onPlaying?.();
            } else if (state === YT_STATE.ENDED) {
                if (started) advance();
                else {
                    const length = playlistLength();
                    if (length > 0 && player.getPlaylistIndex() >= length - 1) player.playVideoAt(0);
                }
            }
        },
        onError(code: number): void {
            if (disposed || failed || !IDLE_SKIP_ERROR_CODES.has(code)) return;

            const length = playlistLength();
            consecutiveErrors++;
            const failedIndex = player?.getPlaylistIndex() ?? -1;
            // All failed once every distinct index errored since the last PLAYING. When the player
            // cannot report its index, fall back to counting consecutive errors.
            let allFailed: boolean;
            if (failedIndex >= 0 && failedIndex < length) {
                failedIndexes.add(failedIndex);
                allFailed = failedIndexes.size >= length;
            } else {
                allFailed = consecutiveErrors >= length;
            }
            if (!player || allFailed) {
                failed = true;
                onFailure();
            } else if (started || ensureOrder()) {
                started = true;
                advance(true);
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
