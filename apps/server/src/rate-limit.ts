export function createSlidingWindow(limit: number, windowMs: number) {
    const hits = new Map<string, number[]>();

    function recent(key: string, now: number): number[] {
        const start = now - windowMs;
        const kept = (hits.get(key) ?? []).filter((at) => at > start);
        hits.set(key, kept);
        return kept;
    }

    return {
        allow(key: string, now: number): boolean {
            const kept = recent(key, now);
            if (kept.length >= limit) return false;
            kept.push(now);
            return true;
        },
        blocked(key: string, now: number): boolean {
            return recent(key, now).length >= limit;
        },
    };
}
