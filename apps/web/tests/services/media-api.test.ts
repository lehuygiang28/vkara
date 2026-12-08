// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { searchTikTok } from '@/services/tiktok-api';
import {
    checkEmbeddableStatus,
    fetchPlaylistDetails,
    getRelatedVideos,
    getYoutubeSuggestions,
    searchYoutube,
} from '@/services/youtube-api';

const env = vi.hoisted(() => ({
    NEXT_PUBLIC_API_URL: 'https://api.example',
    NEXT_PUBLIC_TIKTOK_API_URL: '/proxy',
}));
vi.mock('@/env', () => ({ env }));

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
    env.NEXT_PUBLIC_TIKTOK_API_URL = '/proxy';
    localStorage.setItem('vkara_device_id', 'browser-device');
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
});

function expectPost(url: string, body: object, signal?: AbortSignal) {
    expect(fetchMock).toHaveBeenLastCalledWith(
        url,
        expect.objectContaining({ method: 'POST', body: JSON.stringify(body), signal }),
    );
}

it('preserves explicit playlist options, including false and zero, but omits unspecified options', async () => {
    const { signal } = new AbortController();
    fetchMock.mockImplementation(async () => Response.json({ items: [] }));
    await expect(
        fetchPlaylistDetails('PL123', { videoLimit: 0, fetchAll: false }, signal),
    ).resolves.toEqual({ items: [] });
    expectPost(
        'https://api.example/playlist',
        { playlistUrlOrId: 'PL123', videoLimit: 0, fetchAll: false },
        signal,
    );
    await fetchPlaylistDetails('PL123');
    expectPost('https://api.example/playlist', { playlistUrlOrId: 'PL123' });
});

it('sends search and related pagination and returns only the items and continuation', async () => {
    fetchMock.mockImplementation(async () =>
        Response.json({ items: [], continuation: 'page-2', extra: true }),
    );
    const { signal } = new AbortController();
    await expect(searchYoutube({ query: 'song', isKaraoke: true, signal })).resolves.toEqual({
        items: [],
        continuation: 'page-2',
    });
    expectPost('https://api.example/search', { query: 'karaoke song' }, signal);
    await searchYoutube({ query: 'song', isKaraoke: false, continuation: 'page-2' });
    expectPost('https://api.example/search', { query: 'song', continuation: 'page-2' });
    await expect(getRelatedVideos('video', 'page-2', signal)).resolves.toEqual({
        items: [],
        continuation: 'page-2',
    });
    expectPost('https://api.example/related', { videoId: 'video', continuation: 'page-2' }, signal);
    await getRelatedVideos('video', null);
    expectPost('https://api.example/related', { videoId: 'video' });
});

it('returns suggestions and embedding decisions from their own endpoints', async () => {
    const { signal } = new AbortController();
    const decisions = [{ videoId: 'blocked', canEmbed: false }];
    fetchMock
        .mockResolvedValueOnce(Response.json(['song']))
        .mockResolvedValueOnce(Response.json(decisions));
    await expect(getYoutubeSuggestions('son', signal)).resolves.toEqual(['song']);
    expectPost('https://api.example/suggestions', { query: 'son' }, signal);
    await expect(checkEmbeddableStatus(['blocked'], signal)).resolves.toEqual(decisions);
    expectPost('https://api.example/check-embeddable', { videoIds: ['blocked'] }, signal);
});

it('uses the proxy for the first TikTok page and the configured origin for a paginated search', async () => {
    fetchMock.mockResolvedValueOnce(
        Response.json({ items: [], cursor: '3', searchId: 'search-session' }),
    );
    await expect(searchTikTok({ query: ' song ', isKaraoke: true })).resolves.toEqual({
        items: [],
        continuation: '3',
        searchId: 'search-session',
    });
    expectPost('/proxy/tiktok/search', { query: 'karaoke  song', deviceId: 'browser-device' });

    env.NEXT_PUBLIC_TIKTOK_API_URL = 'https://tiktok.example/subpath';
    const { signal } = new AbortController();
    fetchMock.mockResolvedValueOnce(Response.json({ items: [], cursor: null }));
    await expect(
        searchTikTok({
            query: 'song',
            isKaraoke: false,
            continuation: '3',
            searchId: 'search-session',
            signal,
        }),
    ).resolves.toEqual({ items: [], continuation: null, searchId: null });
    expectPost(
        'https://tiktok.example/tiktok/search',
        { query: 'song', deviceId: 'browser-device', cursor: 3, searchId: 'search-session' },
        signal,
    );
});

it.each(['not-a-number', '0', '-2', 'Infinity'])(
    'omits a stale search ID with invalid TikTok cursor %s',
    async (continuation) => {
        fetchMock.mockResolvedValueOnce(Response.json({ items: [], cursor: null }));
        await searchTikTok({ query: ' song ', isKaraoke: false, continuation, searchId: 'stale' });
        expectPost('/proxy/tiktok/search', { query: 'song', deviceId: 'browser-device' });
    },
);

it('sends a valid TikTok cursor even when the server did not issue a search ID', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ items: [], cursor: null }));
    await searchTikTok({ query: 'song', isKaraoke: false, continuation: '1', searchId: null });
    expectPost('/proxy/tiktok/search', { query: 'song', deviceId: 'browser-device', cursor: 1 });
});

it('reports a TikTok API error and falls back to HTTP context for empty or invalid JSON', async () => {
    fetchMock
        .mockResolvedValueOnce(Response.json({ error: 'Try again later' }, { status: 429 }))
        .mockResolvedValueOnce(Response.json({ error: '' }, { status: 503 }))
        .mockResolvedValueOnce(new Response('<html>bad gateway</html>', { status: 502 }));
    const request = { query: 'song', isKaraoke: false };
    await expect(searchTikTok(request)).rejects.toThrow('Try again later');
    await expect(searchTikTok(request)).rejects.toThrow(
        'API request failed (503) for /tiktok/search',
    );
    await expect(searchTikTok(request)).rejects.toThrow(
        'API request failed (502) for /tiktok/search',
    );
});

it('refuses to issue a TikTok request outside a browser', async () => {
    vi.stubGlobal('window', undefined);
    await expect(searchTikTok({ query: 'song', isKaraoke: false })).rejects.toThrow(
        'deviceId is unavailable',
    );
    expect(fetchMock).not.toHaveBeenCalled();
});
