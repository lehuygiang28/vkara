import Redis from 'ioredis';
import { Client } from 'youtubei';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getCachedChannel, setCachedChannel } from '@/modules/youtube/channel-cache';
import {
    prefetchUniqueChannelVerified,
    resolveChannelVerified,
} from '@/modules/youtube/channel-verified';
import { memoryRedis } from '../../helpers/memory-redis';

const postInnertube = vi.hoisted(() => vi.fn());
vi.mock('@/modules/youtube/innertube-post', () => ({ postInnertube }));

const client = new Client();
let redis: Redis;

beforeEach(() => {
    postInnertube.mockReset();
    const memory = memoryRedis();
    redis = new Redis({ lazyConnect: true });
    vi.spyOn(redis, 'get').mockImplementation((key) => memory.get(String(key)));
    vi.spyOn(redis, 'set').mockImplementation((key, value, ...args) =>
        memory.set(String(key), String(value), ...args),
    );
});

afterEach(() => redis.disconnect());

it('uses a positive cache entry that appears between the initial lookup and provider fetch', async () => {
    const id = 'UC-racing';
    await setCachedChannel(redis, { id, name: 'Artist', verified: true });
    vi.mocked(redis.get).mockResolvedValueOnce(null);

    await expect(resolveChannelVerified(redis, client, id, 'Artist')).resolves.toBe(true);
    expect(postInnertube).not.toHaveBeenCalled();
});

it('retains the cached channel name when a provider badge upgrades its verification', async () => {
    const id = 'UC-upgraded';
    await setCachedChannel(redis, { id, name: 'Cached Artist', verified: false });
    const title = {
        dynamicTextViewModel: {
            rendererContext: {
                accessibilityContext: { label: 'Official Artist Channel' },
            },
        },
    };
    postInnertube.mockResolvedValue({
        data: {
            header: {
                pageHeaderRenderer: {
                    content: { pageHeaderViewModel: { title } },
                },
            },
        },
    });

    await expect(resolveChannelVerified(redis, client, id, '')).resolves.toBe(true);
    await expect(getCachedChannel(redis, id)).resolves.toEqual({
        id,
        name: 'Cached Artist',
        verified: true,
    });
});

it('does not invent a badge when browse returns no response or overwrite a channel on rejection', async () => {
    const id = 'UC-no-badge';
    postInnertube.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Offline'));

    await expect(resolveChannelVerified(redis, client, id, '')).resolves.toBe(false);
    await expect(resolveChannelVerified(redis, client, id, 'Replacement')).resolves.toBe(false);
    await expect(getCachedChannel(redis, id)).resolves.toEqual({ id, name: id, verified: false });
});

it('prefetches only identified channels and keeps a verified badge across duplicate rows', async () => {
    const id = 'UC-deduped';
    await prefetchUniqueChannelVerified(redis, client, [
        { name: 'No ID', verified: false },
        { id, name: 'Artist', verified: true },
        { id, name: 'Artist', verified: false },
    ]);

    await expect(getCachedChannel(redis, id)).resolves.toEqual({
        id,
        name: 'Artist',
        verified: true,
    });
    expect(postInnertube).not.toHaveBeenCalled();
});
