import { describe, expect, it, vi } from 'vitest';
import type Redis from 'ioredis';

import { mgetEmbeddability, setEmbeddabilityMany } from '@/modules/youtube/embed-playability-cache';

describe('embed-playability-cache', () => {
    it('does not contact Redis for an empty read or write batch', async () => {
        const mget = vi.fn<Redis['mget']>();
        const pipeline = vi.fn();
        const redis = { mget, pipeline } as unknown as Redis;
        expect(await mgetEmbeddability(redis, [])).toEqual(new Map());
        await setEmbeddabilityMany(redis, []);
        expect(mget).not.toHaveBeenCalled();
        expect(pipeline).not.toHaveBeenCalled();
    });

    it('maps MGET values to booleans', async () => {
        const mget = vi.fn<Redis['mget']>().mockResolvedValue(['1', '0', null]);
        const redis = { mget } as unknown as Redis;

        const map = await mgetEmbeddability(redis, ['a', 'b', 'c']);

        expect(mget).toHaveBeenCalledWith('youtube-embed:a', 'youtube-embed:b', 'youtube-embed:c');
        expect(map.get('a')).toBe(true);
        expect(map.get('b')).toBe(false);
        expect(map.get('c')).toBeUndefined();
    });

    it('writes SETEX via pipeline', async () => {
        const setex = vi.fn().mockReturnThis();
        const exec = vi.fn().mockResolvedValue([]);
        const pipeline = vi.fn(() => ({ setex, exec }));
        const redis = { pipeline } as unknown as Redis;
        const embed = { VKARA_EMBED_CACHE_TTL_SECONDS: '3600' };

        await setEmbeddabilityMany(
            redis,
            [
                { videoId: 'v1', canEmbed: true },
                { videoId: 'v2', canEmbed: false },
            ],
            embed,
        );

        expect(pipeline).toHaveBeenCalled();
        expect(setex).toHaveBeenCalledWith('youtube-embed:v1', 3600, '1');
        expect(setex).toHaveBeenCalledWith('youtube-embed:v2', 3600, '0');
        expect(exec).toHaveBeenCalled();
    });
});
