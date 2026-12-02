import { describe, expect, it } from 'vitest';

import { createResultCache } from '../src/result-cache';

describe('createResultCache', () => {
    it('loads a key once and remembers false', async () => {
        const cache = createResultCache<boolean>(2);
        let calls = 0;
        const load = async () => {
            calls += 1;
            return false;
        };

        expect(await cache.get('a', load)).toBe(false);
        expect(await cache.get('a', load)).toBe(false);
        expect(calls).toBe(1);
    });

    it('drops the oldest key after the cap', async () => {
        const cache = createResultCache<string>(2);
        await cache.get('a', async () => 'A');
        await cache.get('b', async () => 'B');
        await cache.get('c', async () => 'C');

        expect(cache.size()).toBe(2);
        let reloaded = 0;
        await cache.get('a', async () => {
            reloaded += 1;
            return 'A2';
        });
        expect(reloaded).toBe(1);
    });
});
