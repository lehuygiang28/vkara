import { describe, expect, it } from 'vitest';

import {
    createIdleOrder,
    idleStartSeconds,
} from '@/components/player/idle-background/idle-playlist-order';

/** Deterministic RNG cycling through the given values. */
function rngOf(values: number[]) {
    let i = 0;
    return () => values[i++ % values.length];
}

describe('idleStartSeconds', () => {
    it('starts at the offset when the video is longer than it', () => {
        expect(idleStartSeconds(120, 10)).toBe(10);
        expect(idleStartSeconds(11, 10)).toBe(10);
    });

    it.each([10, 9, 0, -1])('starts at 0 when the duration %s is not longer than the offset', (duration) => {
        expect(idleStartSeconds(duration, 10)).toBe(0);
    });

    it.each([undefined, Number.NaN, Number.POSITIVE_INFINITY])(
        'starts at 0 when the duration is unknown (%s)',
        (duration) => {
            expect(idleStartSeconds(duration, 10)).toBe(0);
        },
    );

    it('never seeks when the offset is 0', () => {
        expect(idleStartSeconds(120, 0)).toBe(0);
    });
});

describe('createIdleOrder', () => {
    it('keeps playlist order when shuffle is off', () => {
        const order = createIdleOrder({ shuffle: false, rng: rngOf([0.5]) });
        order.sync(4);
        const seen = [order.current()];
        for (let i = 0; i < 4; i++) seen.push(order.advance());
        expect(seen).toEqual([0, 1, 2, 3, 0]);
    });

    it('builds a permutation of every index when shuffle is on', () => {
        const order = createIdleOrder({ shuffle: true, rng: rngOf([0.1, 0.7, 0.3, 0.9]) });
        order.sync(5);
        expect([...order.snapshot()].sort()).toEqual([0, 1, 2, 3, 4]);
        expect(order.snapshot()).not.toEqual([0, 1, 2, 3, 4]);
    });

    it('is deterministic for the same RNG sequence', () => {
        const build = () => {
            const order = createIdleOrder({ shuffle: true, rng: rngOf([0.2, 0.8, 0.4]) });
            order.sync(6);
            return order.snapshot();
        };
        expect(build()).toEqual(build());
    });

    it('plays every video once per pass and reshuffles on loop without repeating the last video', () => {
        const order = createIdleOrder({ shuffle: true, rng: rngOf([0.9, 0.1, 0.5, 0.3, 0.7]) });
        order.sync(4);
        const passes: number[][] = [];
        let pass: number[] = [];
        for (let i = 0; i < 12; i++) {
            const index = order.current()!;
            order.markPlayed(index);
            pass.push(index);
            if (pass.length === 4) {
                passes.push(pass);
                pass = [];
            }
            order.advance();
        }
        for (const p of passes) expect([...p].sort()).toEqual([0, 1, 2, 3]);
        for (let i = 1; i < passes.length; i++) {
            expect(passes[i][0]).not.toBe(passes[i - 1][3]);
        }
    });

    it('never returns undefined and handles a single video', () => {
        const order = createIdleOrder({ shuffle: true, rng: rngOf([0.5]) });
        order.sync(1);
        for (let i = 0; i < 5; i++) {
            expect(order.current()).toBe(0);
            expect(order.advance()).toBe(0);
        }
    });

    it('rebuilds when the playlist length becomes known or changes', () => {
        const order = createIdleOrder({ shuffle: true, rng: rngOf([0.4, 0.6]) });
        expect(order.sync(0)).toBe(true);
        expect(order.current()).toBeUndefined();
        expect(order.sync(3)).toBe(true);
        expect(order.sync(3)).toBe(false);
        expect(order.snapshot()).toHaveLength(3);
    });
});
