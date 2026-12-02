import { describe, expect, it } from 'vitest';
import type { Redis } from 'ioredis';

import { memoryJsonCache, redisJsonCache, rememberJson, type JsonCache } from '../src/json-cache';
import { redisRoomStore } from '../src/store';

describe('memoryJsonCache', () => {
    it('forgets a value after its ttl', async () => {
        let now = 0;
        const cache = memoryJsonCache(() => now);
        await cache.set('yt:suggest:ab', '["ab"]', 10);

        now = 9_999;
        expect(await cache.get('yt:suggest:ab')).toBe('["ab"]');
        now = 10_000;
        expect(await cache.get('yt:suggest:ab')).toBeNull();
    });
});

describe('redis adapters', () => {
    it('stores room and search values with an expiry', async () => {
        const calls: unknown[][] = [];
        const redis = {
            async set(...args: unknown[]) {
                calls.push(args);
                return 'OK';
            },
            async expire(...args: unknown[]) {
                calls.push(['EXPIRE', ...args]);
                return 1;
            },
        } as unknown as Redis;

        await redisRoomStore(redis).set('room:1234', '{}', 86_400);
        await redisRoomStore(redis).setNx('room:5678', '{}', 86_400);
        await redisRoomStore(redis).expire('room:1234', 86_400);
        await redisJsonCache(redis).set('yt:search:karaoke', '{"items":[]}', 120);

        expect(calls).toEqual([
            ['room:1234', '{}', 'EX', 86_400],
            ['room:5678', '{}', 'EX', 86_400, 'NX'],
            ['EXPIRE', 'room:1234', 86_400],
            ['yt:search:karaoke', '{"items":[]}', 'EX', 120],
        ]);
    });
});

describe('rememberJson', () => {
    it('loads once when two callers miss the same key', async () => {
        const cache = memoryJsonCache();
        let release: () => void = () => {};
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        let calls = 0;
        const load = async () => {
            calls += 1;
            await gate;
            return { items: ['song'] };
        };

        const first = rememberJson(cache, 'yt:suggest:ab', 30, load);
        await new Promise((resolve) => setTimeout(resolve, 0));
        const second = rememberJson(cache, 'yt:suggest:ab', 30, load);
        release();

        const firstPage = await first;
        const secondPage = await second;
        expect(firstPage).toEqual({ items: ['song'] });
        expect(secondPage).toEqual({ items: ['song'] });
        firstPage.items.push('extra');
        expect(secondPage.items).toEqual(['song']);
        expect(calls).toBe(1);
    });

    it('does not share a value the caller refuses to cache', async () => {
        const cache = memoryJsonCache();
        let calls = 0;
        const load = async () => {
            calls += 1;
            return { continuation: `cursor-${calls}` };
        };
        const options = { store: (page: { continuation: string }) => page.continuation == null };

        const first = await rememberJson(cache, 'yt:search:ab', 30, load, options);
        const second = await rememberJson(cache, 'yt:search:ab', 30, load, options);

        expect(first).toEqual({ continuation: 'cursor-1' });
        expect(second).toEqual({ continuation: 'cursor-2' });
        expect(calls).toBe(2);
        expect(await cache.get('yt:search:ab')).toBeNull();
    });

    it('loads when the cache read does not answer', async () => {
        const cache = {
            async get() {
                return new Promise<string | null>(() => {});
            },
            async set() {},
        } as JsonCache;

        await expect(
            rememberJson(cache, 'yt:search:ab', 30, async () => 'fresh', { timeoutMs: 20 }),
        ).resolves.toBe('fresh');
    });
});
