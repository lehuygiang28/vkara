const SEEK_SETTLE_MS = 4000;

export function createSeekSettlement() {
    let seek: { target: number; previous: number; at: number } | undefined;

    return {
        start(target: number, previous: number) {
            seek = { target, previous, at: Date.now() };
        },
        clear() {
            seek = undefined;
        },
        accepts(sample: number) {
            if (!seek) return true;
            const elapsed = Date.now() - seek.at;
            // Allow keyframe rounding and progress toward the target, but not old samples.
            const targetDistance = Math.abs(sample - seek.target);
            if (elapsed < SEEK_SETTLE_MS && (!Number.isFinite(sample) ||
                targetDistance > 2 + elapsed / 1000 || targetDistance > Math.abs(sample - seek.previous))) {
                return false;
            }
            seek = undefined;
            return true;
        },
    };
}
