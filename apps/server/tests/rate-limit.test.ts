import { describe, expect, it } from 'vitest';

import { createSlidingWindow } from '../src/rate-limit';

describe('createSlidingWindow', () => {
    it('refuses the request that crosses the limit inside the window', () => {
        const window = createSlidingWindow(2, 1_000);

        expect(window.allow('ip', 0)).toBe(true);
        expect(window.allow('ip', 10)).toBe(true);
        expect(window.allow('ip', 20)).toBe(false);
    });

    it('allows the same key again after the window slides past', () => {
        const window = createSlidingWindow(1, 1_000);

        expect(window.allow('ip', 0)).toBe(true);
        expect(window.allow('ip', 1_000)).toBe(true);
    });

    it('drops a key once every hit has left the window', () => {
        const window = createSlidingWindow(2, 1_000);

        expect(window.allow('ip', 0)).toBe(true);
        expect(window.size()).toBe(1);
        expect(window.blocked('ip', 1_001)).toBe(false);
        expect(window.size()).toBe(0);
    });
});
