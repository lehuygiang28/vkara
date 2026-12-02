import { describe, expect, it } from 'vitest';
import type { Redis } from 'ioredis';

import { memoryJsonCache, redisJsonCache } from '../src/json-cache';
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
