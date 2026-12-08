import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { closeSharedTikTokPool, getSharedTikTokPool } from '../src/browser-pool';
import { TikTokEmptyProbeError } from '../src/errors';

const launch = vi.hoisted(() => vi.fn());
vi.mock('playwright', () => ({ chromium: { launch } }));

function browserFixture(
    scrollIds: string[],
    options: {
        navigate?: (respond: (body: string, cursor?: number, keyword?: string) => void) => void;
        scrollResponds?: boolean;
    } = {},
) {
    vi.stubEnv('VKARA_TIKTOK_SEARCH_PAGE_SIZE', '2');
    const events = new EventEmitter();
    let location = '';
    let scrollCursor = 10;
    function respond(body: string, cursor = 0, keyword = 'music') {
        events.emit('response', {
            url: () =>
                `https://example.test/api/search/general/full?keyword=${encodeURIComponent(keyword)}&cursor=${cursor}`,
            text: async () => body,
        });
    }
    function batch(cursor: number, ids: string[], keyword?: string) {
        respond(
            JSON.stringify({
                status_code: 0,
                cursor: cursor + 10,
                has_more: 1,
                data: ids.map((id) => ({ type: 1, item: { id } })),
            }),
            cursor,
            keyword,
        );
    }
    function navigate() {
        const keyword = new URL(location).searchParams.get('q');
        if (keyword === null) return;
        if (options.navigate) options.navigate(respond);
        else batch(0, ['a', 'b', 'c'], keyword);
        scrollCursor = 10;
    }
    const page = Object.assign(events, {
        url: () => location,
        goto: vi.fn(async (url: string) => {
            location = url;
            navigate();
        }),
        reload: vi.fn(async () => navigate()),
        waitForTimeout: vi.fn<(delay: number) => Promise<void>>(async () => {}),
        locator: () => ({ count: async () => 0 }),
        mouse: {
            wheel: vi.fn(async () => {
                if (options.scrollResponds === false) return;
                const keyword = new URL(location).searchParams.get('q') ?? undefined;
                batch(scrollCursor, scrollIds, keyword);
                scrollCursor += 10;
            }),
        },
        close: vi.fn(async () => {}),
    });
    const close = vi.fn(async () => {});
    const closeContext = vi.fn(async () => {});
    const addInitScript = vi.fn<(script: () => void) => Promise<void>>(async () => {});
    const newContext = vi.fn(async () => ({
        newPage: async () => page,
        close: closeContext,
        addInitScript,
    }));
    launch.mockResolvedValue({ close, newContext });
    return { pool: getSharedTikTokPool(), close, closeContext, newContext, addInitScript, page };
}

afterEach(async () => {
    await closeSharedTikTokPool();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const query = { keyword: 'music', deviceId: 'phone' };

it('fills a client page from cache and scroll results without repeating videos', async () => {
    const { pool } = browserFixture(['c', 'd']);
    const first = await pool.search(query);
    expect(first.videos.map((v) => v.id)).toEqual(['a', 'b']);
    expect(first).toMatchObject({ cursor: 2, hasMore: true, metrics: { cachedTotal: 3 } });
    const next = await pool.search({ ...query, cursor: first.cursor, searchId: first.searchId });
    expect(next.videos.map((v) => v.id)).toEqual(['c', 'd']);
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
    await expect(pool.search({ ...continuation, searchId: fresh.searchId })).resolves.toMatchObject(
        {
            cursor: 3,
            videos: [{ id: 'c' }],
            hasMore: false,
        },
    );
    await closeSharedTikTokPool();
    expect(close).toHaveBeenCalledOnce();
    await expect(
        getSharedTikTokPool().search({ ...continuation, searchId: fresh.searchId }),
    ).rejects.toThrow(/session/i);
});

it('ignores unrelated, malformed, and unsuccessful responses while waiting for results', async () => {
    vi.useFakeTimers();
    const { pool, page } = browserFixture([], {
        navigate(respond) {
            respond('{"status_code":0}', 10);
            respond('');
            respond('  ');
            respond('{');
            respond('{"status_code":203}');
            setTimeout(() => respond('{"status_code":0}'), 300);
        },
    });
    await pool.init();
    const search = pool.search(query);
    await vi.advanceTimersByTimeAsync(400);
    await expect(search).resolves.toMatchObject({ videos: [], cursor: 0, hasMore: false });
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.listenerCount('response')).toBe(0);
});

it('reloads after empty probes and returns the final probe error after three attempts', async () => {
    vi.useFakeTimers();
    const { pool, page } = browserFixture([], { navigate: (respond) => respond('') });
    await pool.init();
    const search = expect(pool.search(query)).rejects.toBeInstanceOf(TikTokEmptyProbeError);
    await vi.advanceTimersByTimeAsync(1_200);
    await search;
    expect(page.reload).toHaveBeenCalledTimes(2);
    expect(page.waitForTimeout).toHaveBeenCalledExactlyOnceWith(800);
    expect(page.listenerCount('response')).toBe(0);
});

it('backs off after a timeout and can still capture results after navigation rejects', async () => {
    vi.useFakeTimers();
    let attempts = 0;
    const { pool, page } = browserFixture([], {
        navigate(respond) {
            if (++attempts === 2)
                respond('{"status_code":0,"data":[{"type":1,"item":{"id":"a"}}]}');
        },
    });
    const goto = page.goto.getMockImplementation();
    const reload = page.reload.getMockImplementation();
    page.goto.mockImplementation(async (url) => {
        await goto?.(url);
        if (url.includes('/search')) throw new Error('Navigation interrupted');
    });
    page.reload.mockImplementation(async () => {
        await reload?.();
        throw new Error('Reload interrupted');
    });
    await pool.init();
    const search = pool.search(query);
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(search).resolves.toMatchObject({ videos: [{ id: 'a' }], hasMore: false });
    expect(page.waitForTimeout).toHaveBeenCalledWith(700);
    expect(page.reload).toHaveBeenCalledOnce();
    expect(page.listenerCount('response')).toBe(0);
});

it('uses cached results without scrolling, then returns to the session keyword before loading more', async () => {
    const { pool, page } = browserFixture(['d']);
    const first = await pool.search(query);
    const cached = await pool.search({ ...query, cursor: 1, searchId: first.searchId });
    expect(cached).toMatchObject({ videos: [{ id: 'b' }, { id: 'c' }], cursor: 3 });
    expect(cached.metrics.scrollBatches).toBeUndefined();
    expect(page.mouse.wheel).not.toHaveBeenCalled();

    await pool.search({ keyword: 'dance', deviceId: 'tablet' });
    const goto = page.goto.getMockImplementation();
    page.goto.mockImplementationOnce(async (url) => {
        await goto?.(url);
        throw new Error('Navigation interrupted');
    });
    const next = await pool.search({ ...query, cursor: cached.cursor, searchId: first.searchId });
    expect(page.goto).toHaveBeenLastCalledWith(
        'https://www.tiktok.com/search?q=music',
        expect.anything(),
    );
    expect(next).toMatchObject({
        videos: [{ id: 'd' }],
        cursor: 4,
        hasMore: false,
        metrics: { scrollBatches: 2 },
    });
});

it('returns the remaining cache and marks pagination exhausted when scrolling times out', async () => {
    vi.useFakeTimers();
    const { pool, page } = browserFixture([], { scrollResponds: false });
    const first = await pool.search(query);
    const next = pool.search({ ...query, cursor: first.cursor, searchId: first.searchId });
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(next).resolves.toMatchObject({
        videos: [{ id: 'c' }],
        cursor: 3,
        hasMore: false,
        metrics: { scrollBatches: 1 },
    });
    expect(page.listenerCount('response')).toBe(0);
});

it('reports expired sessions on initial and continuation requests and prunes idle sessions periodically', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    vi.stubEnv('VKARA_TIKTOK_SEARCH_SESSION_TTL_SECONDS', '2');
    vi.stubEnv('VKARA_TIKTOK_SEARCH_PRUNE_INTERVAL_SECONDS', '5');
    vi.stubEnv('VKARA_TIKTOK_SEARCH_MAX_DEVICE_SESSIONS', '2');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { pool } = browserFixture([]);

    await expect(pool.search({ ...query, deviceId: ' ' })).rejects.toThrow(/deviceId/);
    const first = await pool.search(query);
    vi.setSystemTime(1_000);
    await pool.search({ ...query, deviceId: 'tablet' });
    expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('nearing cap'),
        expect.objectContaining({ activeDeviceSessions: 2 }),
    );

    vi.setSystemTime(2_500);
    const replacement = await pool.search({ ...query, deviceId: 'laptop' });
    expect(replacement.metrics).toMatchObject({
        prunedTtl: 1,
        activeDeviceSessions: 2,
        evictedLru: false,
    });
    await expect(
        pool.search({ ...query, cursor: first.cursor, searchId: first.searchId }),
    ).rejects.toThrow(/expired/);

    vi.setSystemTime(4_000);
    const next = await pool.search({
        ...query,
        deviceId: 'laptop',
        cursor: 1,
        searchId: replacement.searchId,
    });
    expect(next.metrics).toMatchObject({ prunedTtl: 1, activeDeviceSessions: 1 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(info).toHaveBeenCalledWith(expect.stringContaining('Pruned expired'), {
        prunedCount: 1,
        activeDeviceSessions: 0,
    });
});

it('configures headed Chromium and releases remaining resources even when close fails', async () => {
    vi.useFakeTimers();
    vi.stubEnv('PLAYWRIGHT_HEADED', '1');
    vi.stubEnv('PLAYWRIGHT_PROXY_SERVER', 'http://proxy.example.test:8080');
    vi.stubEnv('PLAYWRIGHT_PROXY_USERNAME', 'fixture-user');
    vi.stubEnv('PLAYWRIGHT_PROXY_PASSWORD', 'fixture-password');
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { pool, page, closeContext, close, newContext, addInitScript } = browserFixture([]);
    page.waitForTimeout.mockImplementationOnce(async (ms) => vi.advanceTimersByTime(ms));
    expect(pool.warmupMs).toBe(0);
    await pool.init();
    expect(pool.warmupMs).toBe(800);
    expect(launch).toHaveBeenLastCalledWith(expect.objectContaining({ headless: false }));
    expect(newContext).toHaveBeenCalledWith(
        expect.objectContaining({
            proxy: {
                server: 'http://proxy.example.test:8080',
                username: 'fixture-user',
                password: 'fixture-password',
            },
        }),
    );
    expect(info).toHaveBeenCalledWith(expect.stringContaining('proxy configured'), {
        server: 'http://proxy.example.test:8080',
        hasAuth: true,
    });
    const script = addInitScript.mock.calls[0]?.[0];
    const navigator = { webdriver: true };
    vi.stubGlobal('navigator', navigator);
    script?.();
    expect(navigator.webdriver).toBe(false);
    const first = await pool.search(query);
    page.close.mockRejectedValueOnce(new Error('Page disconnected'));
    closeContext.mockRejectedValueOnce(new Error('Context disconnected'));
    close.mockRejectedValueOnce(new Error('Browser disconnected'));
    await pool.close();
    expect(close).toHaveBeenCalledOnce();
    await expect(
        pool.search({ ...query, cursor: first.cursor, searchId: first.searchId }),
    ).rejects.toThrow(/expired/);
    expect(newContext).toHaveBeenCalledTimes(2);
});

it('reopens the exact search keyword when another keyword contains it', async () => {
    vi.useFakeTimers();
    const { pool } = browserFixture(['d']);
    const first = await pool.search(query);
    await pool.search({ keyword: 'musical', deviceId: 'tablet' });
    const next = pool.search({ ...query, cursor: first.cursor, searchId: first.searchId });
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(next).resolves.toMatchObject({ videos: [{ id: 'c' }, { id: 'd' }] });
});
