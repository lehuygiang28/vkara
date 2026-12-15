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
            const elapsed = Math.max(0, Date.now() - seek.at);
            // Allow keyframe rounding and progress toward the target, but not old samples.
            const targetDistance = Math.abs(sample - seek.target);
            const movedTowardTarget = seek.target === seek.previous ||
                (seek.target < seek.previous ? sample < seek.previous : sample > seek.previous);
            if (!Number.isFinite(sample) ||
                targetDistance > 2 + elapsed / 1000 ||
                (targetDistance > 2 && (!movedTowardTarget ||
                    targetDistance > Math.abs(sample - seek.previous)))) {
                return false;
            }
            seek = undefined;
            return true;
        },
    };
}
