import { beforeEach, expect, it, vi } from 'vitest';
import type { PoolSearchResult } from '@vkara/tiktok/browser-pool';

import { searchTiktokElysia, shutdownTikTokPool, warmupTikTokPool } from '@/tiktok';

const { getPool, closePool, pool, capture, warn } = vi.hoisted(() => {
    const pool = { search: vi.fn(), init: vi.fn(), warmupMs: 24 };
    return {
        getPool: vi.fn(() => pool),
        closePool: vi.fn(),
        pool,
        capture: vi.fn(),
        warn: vi.fn(),
    };
});

vi.mock('@vkara/tiktok/browser-pool', () => ({
    getSharedTikTokPool: getPool,
    closeSharedTikTokPool: closePool,
}));
vi.mock('@/sentry', () => ({ captureUnexpected: capture }));
vi.mock('@/utils/logger', () => ({
    createContextLogger: () => ({ info: vi.fn(), error: vi.fn(), warn }),
}));

const searchPage = {
    videos: [
        {
            id: '7340000000000000000',
            desc: 'Late night karaoke',
            createTime: 1_704_067_200,
            duration: 95,
            cover: '',
            coverUrls: [],
            playUrl: '',
            isLive: false,
            isImagePost: false,
            imageCount: 0,
            author: { uniqueId: 'nightduets', nickname: 'Night Duets' },
            stats: { playCount: 300, diggCount: 15, commentCount: 2, shareCount: 1 },
            url: 'https://www.tiktok.com/@nightduets/video/7340000000000000000',
        },
    ],
    cursor: 12,
    hasMore: true,
    searchId: 'night-duets-session',
    elapsedMs: 31,
    metrics: { activeDeviceSessions: 1, cachedTotal: 1 },
} satisfies PoolSearchResult;

function post(body: object) {
    return searchTiktokElysia.handle(
        new Request('http://localhost/tiktok/search', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
        }),
    );
}

beforeEach(() => {
    vi.clearAllMocks();
});

it('maps a real HTTP search and uses the returned cursor and session on the next page', async () => {
    pool.search.mockResolvedValueOnce(searchPage).mockResolvedValueOnce({
        ...searchPage,
        videos: [],
        hasMore: false,
        searchId: '',
    });

    const first = await post({ query: '  karaoke  ', deviceId: '  karaoke-device  ' });
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toContain('application/json');
    const body = await first.json();
    expect(body).toEqual({
        items: [
            {
                id: '7340000000000000000',
                title: 'Late night karaoke',
                duration: 95,
                duration_formatted: '01:35',
                type: 'video',
                uploadedAt: '',
                url: 'https://www.tiktok.com/@nightduets/video/7340000000000000000',
                views: 300,
                channels: [{ name: 'Night Duets', verified: false }],
                thumbnails: [],
                isLive: false,
                source: 'tiktok',
            },
        ],
        cursor: '12',
        hasMore: true,
        searchId: 'night-duets-session',
    });

    const last = await post({
        query: 'karaoke',
        deviceId: 'karaoke-device',
        cursor: body.cursor,
        searchId: body.searchId,
    });
    expect(last.status).toBe(200);
    expect(await last.json()).toEqual({ items: [], cursor: null, hasMore: false, searchId: null });
    expect(pool.search.mock.calls).toEqual([
        [
            {
                keyword: 'karaoke',
                deviceId: 'karaoke-device',
                cursor: undefined,
                searchId: undefined,
            },
        ],
        [
            {
                keyword: 'karaoke',
                deviceId: 'karaoke-device',
                cursor: 12,
                searchId: 'night-duets-session',
            },
        ],
    ]);
});

it.each([
    ['blank query', { query: '  ', deviceId: 'tv' }],
    ['missing device', { query: 'karaoke' }],
    ['cursor without session', { query: 'karaoke', deviceId: 'tv', cursor: '12' }],
])('returns HTTP 400 without touching the pool for %s', async (_label, body) => {
    const response = await post(body);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ type: 'validation', on: 'body' });
    expect(getPool).not.toHaveBeenCalled();
});

it.each([
    [new Error('Browser disconnected'), 'Browser disconnected'],
    ['browser disconnected', 'TikTok search failed'],
])('returns HTTP 502 and reports a pool rejection (%s)', async (error, message) => {
    pool.search.mockRejectedValueOnce(error);

    const response = await post({ query: 'karaoke', deviceId: 'tv' });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: message });
    expect(capture).toHaveBeenCalledWith(error, {
        tags: { area: 'tiktok', route: 'search', kind: 'upstream' },
        level: 'warning',
    });
});

it('uses a short device ID as-is and retains a session on a terminal page', async () => {
    pool.search.mockResolvedValueOnce({ ...searchPage, videos: [], hasMore: false });
    const response = await post({ query: 'karaoke', deviceId: 'tv' });
    expect(await response.json()).toEqual({
        items: [],
        cursor: null,
        hasMore: false,
        searchId: 'night-duets-session',
    });
});

it('starts browser warmup in the background and awaits pool shutdown', async () => {
    pool.init.mockResolvedValueOnce(undefined);
    warmupTikTokPool();
    expect(pool.init).toHaveBeenCalledOnce();

    const failure = new Error('Browser close failed');
    closePool.mockRejectedValueOnce(failure);
    await expect(shutdownTikTokPool()).rejects.toBe(failure);
});

it.each([new Error('Browser unavailable'), 'Browser unavailable'])(
    'logs a background warmup failure (%s)',
    async (failure) => {
        pool.init.mockRejectedValueOnce(failure);
        warmupTikTokPool();
        await Promise.resolve();
        expect(warn).toHaveBeenCalledWith('TikTok pool warmup failed', {
            error: 'Browser unavailable',
        });
    },
);
