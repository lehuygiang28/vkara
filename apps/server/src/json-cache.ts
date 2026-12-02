import type { Redis } from 'ioredis';

export type JsonCache = {
    get(key: string): Promise<string | null>;
    set(key: string, value: string, ttlSeconds: number): Promise<void>;
};

const CACHE_OP_TIMEOUT_MS = 500;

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

type Shared<T> = { value: T; shareable: boolean };

const inflight = new WeakMap<JsonCache, Map<string, Promise<Shared<unknown>>>>();

function flightsFor(cache: JsonCache): Map<string, Promise<Shared<unknown>>> {
    let flights = inflight.get(cache);
    if (!flights) {
        flights = new Map();
        inflight.set(cache, flights);
    }
    return flights;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('cache-timeout')), ms);
        promise.then(
            (value) => {
                clearTimeout(timer);
                resolve(value);
            },
            (error: unknown) => {
                clearTimeout(timer);
                reject(error instanceof Error ? error : new Error('cache-failed'));
            },
        );
    });
}

/**
 * Return a cached JSON value, or load it and store the result.
 * Cache errors and a slow cache never fail the request.
 * A value `store` rejects is not cached and is not shared with another caller.
 */
export async function rememberJson<T>(
    cache: JsonCache | undefined,
    key: string | null,
    ttlSeconds: number,
    load: () => Promise<T>,
    options?: { timeoutMs?: number; store?: (value: T) => boolean },
): Promise<T> {
    if (!cache || !key) return load();
    const timeoutMs = options?.timeoutMs ?? CACHE_OP_TIMEOUT_MS;
    try {
        const hit = await withTimeout(cache.get(key), timeoutMs);
        if (hit !== null) return JSON.parse(hit) as T;
    } catch {
        // A broken or slow cache is a miss.
    }

    const flights = flightsFor(cache);
    const existing = flights.get(key) as Promise<Shared<T>> | undefined;
    if (existing) {
        const shared = await existing;
        if (shared.shareable) return structuredClone(shared.value);
    }

    const pending = (async (): Promise<Shared<T>> => {
        const value = await load();
        const shareable = options?.store?.(value) ?? true;
        if (!shareable) return { value, shareable };
        try {
            await withTimeout(cache.set(key, JSON.stringify(value), ttlSeconds), timeoutMs);
        } catch {
            // The caller still gets the fresh value.
        }
        return { value, shareable };
    })();
    flights.set(key, pending as Promise<Shared<unknown>>);
    try {
        return structuredClone((await pending).value);
    } finally {
        if (flights.get(key) === pending) flights.delete(key);
    }
}
