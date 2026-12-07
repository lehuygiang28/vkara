import Redis from 'ioredis';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client, SearchResult } from 'youtubei';

import {
    CLEANUP_TIMEOUT,
    MAX_INSTANCES_PER_TYPE,
    REDIS_KEY_PREFIXES,
    cleanupOldInstances,
    relatedInstances,
    searchInstances,
    storeContinuation,
} from '@/modules/youtube/cache';

import { memoryRedis } from '../../helpers/memory-redis';

const client = new Client({ oauth: { enabled: false } });
const instance = new SearchResult<'video'>({ client });
const now = new Date('2025-04-25T12:00:00Z').getTime();

describe('YouTube continuation cache', () => {
    let memory: ReturnType<typeof memoryRedis>;
    let redis: Redis;

    beforeEach(() => {
        memory = memoryRedis();
        redis = new Redis({ lazyConnect: true });
        vi.spyOn(redis, 'set').mockImplementation((key, value, ...args) =>
            memory.set(String(key), String(value), ...args),
        );
        vi.spyOn(redis, 'del').mockImplementation(async (keys) => {
            const removed = await Promise.all([keys].flat().map((key) => memory.del(String(key))));
            return removed.reduce((sum, count) => sum + count, 0);
        });
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(now);
    });

    afterEach(() => {
        redis.disconnect();
        vi.useRealTimers();
        searchInstances.clear();
        relatedInstances.clear();
    });

    it('keeps search and related instances separate even when the token is identical', async () => {
        const related = new SearchResult<'video'>({ client });
        await storeContinuation(REDIS_KEY_PREFIXES.SEARCH, 'token', undefined, instance, redis);
        await storeContinuation(REDIS_KEY_PREFIXES.RELATED, 'token', undefined, related, redis);

        expect(searchInstances.get('token')?.instance).toBe(instance);
        expect(relatedInstances.get('token')?.instance).toBe(related);
        expect(await memory.get('search-instance:token')).toBe(String(now));
        expect(await memory.get('related-instance:token')).toBe(String(now));

        vi.setSystemTime(now + CLEANUP_TIMEOUT - 1);
        expect(await memory.get('search-instance:token')).toBe(String(now));
        vi.setSystemTime(now + CLEANUP_TIMEOUT);
        expect(await memory.get('search-instance:token')).toBeNull();
        expect(await memory.get('related-instance:token')).toBeNull();
    });

    it('evicts the oldest entries from memory and Redis, not the first inserted entries', async () => {
        const instances = new Map<string, { instance: typeof instance; timestamp: number }>();
        for (let i = MAX_INSTANCES_PER_TYPE - 1; i >= 0; i--) {
            const token = `token-${i}`;
            instances.set(token, { instance, timestamp: now - MAX_INSTANCES_PER_TYPE + i });
            await memory.set(`search-instance:${token}`, 'marker');
        }
        await memory.set('related-instance:token-0', 'unrelated');

        await storeContinuation(REDIS_KEY_PREFIXES.SEARCH, 'new', instances, instance, redis);

        const removed = Math.ceil(MAX_INSTANCES_PER_TYPE * 0.1);
        expect(instances.size).toBe(MAX_INSTANCES_PER_TYPE + 1 - removed);
        expect(instances.has('token-0')).toBe(false);
        expect(instances.has(`token-${removed - 1}`)).toBe(false);
        expect(instances.has(`token-${removed}`)).toBe(true);
        expect(instances.get('new')?.instance).toBe(instance);
        expect(await memory.get('search-instance:token-0')).toBeNull();
        expect(await memory.get(`search-instance:token-${removed}`)).toBe('marker');
        expect(await memory.get('related-instance:token-0')).toBe('unrelated');
        expect(searchInstances.size).toBe(0);
    });

    it('cleans expired entries from both maps and preserves fresh tokens', async () => {
        for (const map of [searchInstances, relatedInstances]) {
            map.set('expired', { instance, timestamp: now - CLEANUP_TIMEOUT - 1 });
            map.set('fresh', { instance, timestamp: now - CLEANUP_TIMEOUT + 1 });
        }

        await expect(cleanupOldInstances()).resolves.toEqual({
            cleanedSearch: 1,
            cleanedRelated: 1,
        });
        expect([...searchInstances.keys()]).toEqual(['fresh']);
        expect([...relatedInstances.keys()]).toEqual(['fresh']);
        await expect(cleanupOldInstances()).resolves.toEqual({
            cleanedSearch: 0,
            cleanedRelated: 0,
        });
    });
});
