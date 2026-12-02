import type { Redis } from 'ioredis';

export type JsonCache = {
    get(key: string): Promise<string | null>;
    set(key: string, value: string, ttlSeconds: number): Promise<void>;
};

export function memoryJsonCache(now: () => number = Date.now): JsonCache {
    const rows = new Map<string, { value: string; expiresAt: number }>();
    return {
        async get(key) {
            const row = rows.get(key);
            if (!row) return null;
            if (row.expiresAt <= now()) {
                rows.delete(key);
                return null;
            }
            return row.value;
        },
        async set(key, value, ttlSeconds) {
            rows.set(key, { value, expiresAt: now() + ttlSeconds * 1000 });
        },
    };
}

export function redisJsonCache(redis: Redis): JsonCache {
    return {
        async get(key) {
            return redis.get(key);
        },
        async set(key, value, ttlSeconds) {
            await redis.set(key, value, 'EX', ttlSeconds);
        },
    };
}

/** Return a cached JSON value, or load it and store the result. Cache errors never fail the request. */
export async function rememberJson<T>(
    cache: JsonCache | undefined,
    key: string | null,
    ttlSeconds: number,
    load: () => Promise<T>,
): Promise<T> {
    if (!cache || !key) return load();
    try {
        const hit = await cache.get(key);
        if (hit !== null) return JSON.parse(hit) as T;
    } catch {
        // A broken cache is a miss.
    }
    const value = await load();
    try {
        await cache.set(key, JSON.stringify(value), ttlSeconds);
    } catch {
        // The caller still gets the fresh value.
    }
    return value;
}
