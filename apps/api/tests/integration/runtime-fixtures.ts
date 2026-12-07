import type { YouTubeVideo } from '@vkara/youtube';
import { memoryRedis } from '../helpers/memory-redis';

export function runtimeRedis() {
    let base = memoryRedis();
    const hashes = new Map<string, Record<string, string>>();
    const versions = new Map<string, number>();
    const version = (key: string) => versions.get(key) ?? 0;
    const changed = (key: string) => versions.set(key, version(key) + 1);
    const get = (key: string) => base.get(key);
    const set = (key: string, value: string, ...args: unknown[]) => {
        changed(key);
        return base.set(key, value, ...args);
    };
    const del = (key: string) => {
        changed(key);
        return base.del(key);
    };

    return {
        reset() {
            base = memoryRedis();
            hashes.clear();
            versions.clear();
        },
        get,
        set,
        del,
        exists: (key: string) => base.exists(key),
        incr: (key: string) => base.incr(key),
        expire: (key: string, ttl: number) => base.expire(key, ttl),
        sadd: (key: string, member: string) => base.sadd(key, member),
        srem: (key: string, member: string) => base.srem(key, member),
        scard: (key: string) => base.scard(key),
        async getdel(key: string) {
            changed(key);
            return base.getdel(key);
        },
        mget: (...keys: string[]) => Promise.all(keys.map(get)),
        async ping() {
            return 'PONG';
        },
        async hgetall(key: string) {
            return { ...hashes.get(key) };
        },
        async quit() {},
        duplicate() {
            const watched = new Map<string, number>();
            return {
                get,
                async watch(...keys: string[]) {
                    for (const key of keys) watched.set(key, version(key));
                },
                async unwatch() {
                    watched.clear();
                },
                disconnect() {
                    watched.clear();
                },
                multi() {
                    const operations: Array<() => unknown> = [];
                    return {
                        set: (key: string, value: string) => operations.push(() => set(key, value)),
                        del: (key: string) => operations.push(() => del(key)),
                        hset(key: string, ...fields: string[]) {
                            operations.push(() => {
                                const hash = hashes.get(key) ?? {};
                                for (let i = 0; i < fields.length; i += 2) {
                                    const field = fields[i];
                                    const value = fields[i + 1];
                                    if (field !== undefined && value !== undefined)
                                        hash[field] = value;
                                }
                                hashes.set(key, hash);
                            });
                        },
                        hdel(key: string, ...fields: string[]) {
                            operations.push(() => {
                                const hash = hashes.get(key);
                                if (hash) for (const field of fields) delete hash[field];
                            });
                        },
                        async exec() {
                            const conflict = [...watched].some(
                                ([key, before]) => version(key) !== before,
                            );
                            watched.clear();
                            if (conflict) return null;
                            return Promise.all(
                                operations.map(async (operation) => [null, await operation()]),
                            );
                        },
                    };
                },
            };
        },
    };
}

export const offlineRedis = runtimeRedis();

export function song(id: string): YouTubeVideo {
    return {
        id,
        title: `Karaoke ${id}`,
        duration: 180,
        duration_formatted: '3:00',
        type: 'video',
        url: `https://www.youtube.com/watch?v=${id}`,
        uploadedAt: '',
        views: 0,
        channels: [{ name: 'Karaoke', verified: false }],
        thumbnails: [
            { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, width: 480, height: 360 },
        ],
    };
}
