export type Rng = () => number;

export const DEFAULT_IDLE_START_SECONDS = 10;

/** Start offset for a video: 0 when the offset is 0, or the duration is unknown or not longer than the offset. */
export function idleStartSeconds(duration: number | undefined, startAtSeconds: number): number {
    if (!(startAtSeconds > 0)) return 0;
    if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= startAtSeconds) {
        return 0;
    }
    return startAtSeconds;
}

function shuffled(length: number, rng: Rng): number[] {
    const order = Array.from({ length }, (_, index) => index);
    for (let i = length - 1; i > 0; i--) {
        const j = Math.min(i, Math.max(0, Math.floor(rng() * (i + 1))));
        [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
}

/**
 * Playback order over playlist indexes. With shuffle on, a fresh random order is built on the
 * first use and whenever a pass ends; the first item of a new pass never repeats the last
 * played item when there is more than one video.
 */
export function createIdleOrder({ shuffle, rng = Math.random }: { shuffle: boolean; rng?: Rng }) {
    let order: number[] = [];
    let position = 0;
    let length = 0;
    let lastPlayed: number | undefined;

    function rebuild(avoidFirst: number | undefined) {
        if (!shuffle) {
            order = Array.from({ length }, (_, index) => index);
            return;
        }
        order = shuffled(length, rng);
        if (length > 1 && avoidFirst !== undefined && order[0] === avoidFirst) {
            const swap = 1 + Math.min(length - 2, Math.max(0, Math.floor(rng() * (length - 1))));
            [order[0], order[swap]] = [order[swap], order[0]];
        }
    }

    return {
        /** Adopt the playlist length. Returns true when the order was (re)built. */
        sync(nextLength: number): boolean {
            if (nextLength === length && order.length > 0) return false;
            length = Math.max(0, nextLength);
            position = 0;
            rebuild(undefined);
            return true;
        },
        current(): number | undefined {
            return order[position];
        },
        /** Move to the next item, reshuffling when a shuffled pass ends. */
        advance(): number | undefined {
            if (order.length === 0) return undefined;
            position += 1;
            if (position >= order.length) {
                position = 0;
                if (shuffle) rebuild(lastPlayed);
            }
            return order[position];
        },
        /** Align the position with the index the player reports, if it is in this pass. */
        syncIndex(index: number): void {
            const found = order.indexOf(index);
            if (found >= 0) position = found;
        },
        markPlayed(index: number): void {
            lastPlayed = index;
        },
        length(): number {
            return length;
        },
        snapshot(): number[] {
            return [...order];
        },
    };
}
