import type { Redis } from 'ioredis';

export type RoomStore = {
    get(key: string): Promise<string | null>;
    set(key: string, value: string, ttlSeconds?: number): Promise<void>;
    setNx(key: string, value: string, ttlSeconds?: number): Promise<boolean>;
    /**
     * Refresh a key's lifetime without rewriting its value.
     * Returns false when the key is already gone.
     */
    expire(key: string, ttlSeconds: number): Promise<boolean>;
    del(key: string): Promise<void>;
};

export function memoryRoomStore(): RoomStore {
    const data = new Map<string, string>();
    return {
        async get(key) {
            return data.get(key) ?? null;
        },
        async set(key, value) {
            data.set(key, value);
        },
        async setNx(key, value) {
            if (data.has(key)) return false;
            data.set(key, value);
            return true;
        },
        async expire(key) {
            return data.has(key);
        },
        async del(key) {
            data.delete(key);
        },
    };
}

export function redisRoomStore(redis: Redis): RoomStore {
    return {
        async get(key) {
            return redis.get(key);
        },
        async set(key, value, ttlSeconds) {
            if (ttlSeconds && ttlSeconds > 0) {
                await redis.set(key, value, 'EX', ttlSeconds);
                return;
            }
            await redis.set(key, value);
        },
        async setNx(key, value, ttlSeconds) {
            const result =
                ttlSeconds && ttlSeconds > 0
                    ? await redis.set(key, value, 'EX', ttlSeconds, 'NX')
                    : await redis.set(key, value, 'NX');
            return result === 'OK';
        },
        async expire(key, ttlSeconds) {
            const updated = await redis.expire(key, ttlSeconds);
            return updated === 1;
        },
        async del(key) {
            await redis.del(key);
        },
    };
}

export function roomKey(roomId: string): string {
    return `room:${roomId}`;
}
