import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { closeSharedTikTokPool, getSharedTikTokPool } from '../src/browser-pool';

const launch = vi.hoisted(() => vi.fn());
vi.mock('playwright', () => ({ chromium: { launch } }));

function browserFixture(scrollIds: string[]) {
    vi.stubEnv('VKARA_TIKTOK_SEARCH_PAGE_SIZE', '2');
    const events = new EventEmitter();
    let location = '';
    let scrollCursor = 10;
    function respond(cursor: number, ids: string[], hasMore: boolean) {
        events.emit('response', {
            url: () => `https://example.test/api/search/general/full?keyword=music&cursor=${cursor}`,
            text: async () => JSON.stringify({ status_code: 0, cursor: cursor + 10,
                has_more: Number(hasMore), data: ids.map(id => ({ type: 1, item: { id } })) }),
        });
    }
    const page = Object.assign(events, {
        url: () => location,
        goto: async (url: string) => {
            location = url;
            if (new URL(url).searchParams.get('q') === 'music') respond(0, ['a', 'b', 'c'], true);
        },
        waitForTimeout: async () => {},
        locator: () => ({ count: async () => 0 }),
        mouse: { wheel: async () => { respond(scrollCursor, scrollIds, true); scrollCursor += 10; } },
        close: async () => {},
    });
    const close = vi.fn(async () => {});
    launch.mockResolvedValue({ close, newContext: async () => ({
        newPage: async () => page, close: async () => {}, addInitScript: async () => {},
    }) });
    return { pool: getSharedTikTokPool(), close };
}

afterEach(async () => {
    await closeSharedTikTokPool();
    vi.unstubAllEnvs();
});

const query = { keyword: 'music', deviceId: 'phone' };

it('fills a client page from cache and scroll results without repeating videos', async () => {
    const { pool } = browserFixture(['c', 'd']);
    const first = await pool.search(query);
    expect(first.videos.map(v => v.id)).toEqual(['a', 'b']);
    expect(first).toMatchObject({ cursor: 2, hasMore: true, metrics: { cachedTotal: 3 } });
    const next = await pool.search({ ...query, cursor: first.cursor, searchId: first.searchId });
    expect(next.videos.map(v => v.id)).toEqual(['c', 'd']);
    expect(next).toMatchObject({ cursor: 4, searchId: first.searchId, hasMore: true });
    const end = await pool.search({ ...query, cursor: next.cursor, searchId: next.searchId });
    expect(end).toMatchObject({ cursor: 4, videos: [], hasMore: false });
});

it('rejects foreign and stale continuations without poisoning later searches', async () => {
    const { pool, close } = browserFixture([]);
    const first = await pool.search(query);
    const continuation = { ...query, searchId: first.searchId, cursor: first.cursor };
    await expect(pool.search({ ...continuation, deviceId: 'tablet' })).rejects.toThrow(/session/i);
    await expect(pool.search({ ...query, cursor: 2 })).rejects.toThrow(/searchId/);
    const fresh = await pool.search(query);
    expect(fresh.searchId).not.toBe(first.searchId);
    await expect(pool.search(continuation)).rejects.toThrow(/session/i);
    await expect(pool.search({ ...continuation, searchId: fresh.searchId })).resolves.toMatchObject({
        cursor: 3, videos: [{ id: 'c' }], hasMore: false,
    });
    await closeSharedTikTokPool();
    expect(close).toHaveBeenCalledOnce();
    await expect(getSharedTikTokPool().search({ ...continuation, searchId: fresh.searchId })).rejects.toThrow(/session/i);
});
