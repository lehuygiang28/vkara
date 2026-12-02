import type { Redis } from 'ioredis';

export type RoomStore = {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    setNx(key: string, value: string): Promise<boolean>;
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
        async set(key, value) {
            await redis.set(key, value);
        },
        async setNx(key, value) {
            const result = await redis.set(key, value, 'NX');
            return result === 'OK';
        },
        async del(key) {
            await redis.del(key);
        },
    };
}

export function roomKey(roomId: string): string {
    return `room:${roomId}`;
}
