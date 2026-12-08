// @vitest-environment happy-dom

import type { YouTubeVideo } from '@vkara/youtube';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useAppSettingsStore } from '@/store/appSettingsStore';
import { useExperimentsConfigStore } from '@/store/experimentsConfigStore';
import { usePersonalizationStore } from '@/store/personalizationStore';
import { useSearchStore } from '@/store/searchStore';

vi.mock('@/env', () => ({
    env: { NEXT_PUBLIC_API_URL: 'https://api.example.test' },
}));

const search = useSearchStore.getState;
const fetchResponse = vi.fn<typeof fetch>();
const song: YouTubeVideo = {
    id: 'first',
    title: 'First song',
    type: 'video',
    duration: 60,
    duration_formatted: '1:00',
    uploadedAt: '',
    url: 'https://www.youtube.com/watch?v=first',
    views: 0,
    channels: [],
    thumbnails: [],
};
const secondSong = { ...song, id: 'second', title: 'Second song' };

beforeEach(() => {
    fetchResponse.mockReset();
    vi.stubGlobal('fetch', fetchResponse);
});

afterEach(() => {
    search().clearSuggestions();
    search().clearSearchResultsForProviderSwitch();
    useSearchStore.setState(useSearchStore.getInitialState(), true);
    usePersonalizationStore.setState(usePersonalizationStore.getInitialState(), true);
    useAppSettingsStore.setState(useAppSettingsStore.getInitialState(), true);
    useExperimentsConfigStore.setState(useExperimentsConfigStore.getInitialState(), true);
    localStorage.clear();
    document.cookie = 'vkara_did=; max-age=0; path=/';
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('ignores a superseded first-page response even when the transport resolves after abort', async () => {
    const stale = Promise.withResolvers<Response>();
    const current = Promise.withResolvers<Response>();
    fetchResponse.mockReturnValueOnce(stale.promise).mockReturnValueOnce(current.promise);

    const oldSearch = search().performSearch('old song');
    const newSearch = search().performSearch('  new song  ');
    expect(fetchResponse.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);

    current.resolve(Response.json({ items: [secondSong], continuation: 'next-current' }));
    await newSearch;
    stale.resolve(Response.json({ items: [song], continuation: 'next-stale' }));
    await oldSearch;

    expect(search()).toMatchObject({
        searchQuery: 'new song',
        searchResults: [secondSong],
        nextToken: 'next-current',
        isLoading: false,
        error: null,
    });
    expect(usePersonalizationStore.getState().searchHistory.map(({ query }) => query)).toEqual([
        'new song',
    ]);
});

it('does not append a stale page or replace the new search continuation', async () => {
    const stale = Promise.withResolvers<Response>();
    fetchResponse
        .mockResolvedValueOnce(Response.json({ items: [song], continuation: 'old-page' }))
        .mockReturnValueOnce(stale.promise)
        .mockResolvedValueOnce(Response.json({ items: [secondSong], continuation: 'new-page' }));

    await search().performSearch('old song');
    const oldPage = search().loadMore();
    expect(search().isLoadingMore).toBe(true);
    await search().performSearch('new song');

    stale.resolve(Response.json({ items: [{ ...song, id: 'stale' }], continuation: 'stale-next' }));
    await oldPage;

    expect(search()).toMatchObject({
        searchQuery: 'new song',
        searchResults: [secondSong],
        nextToken: 'new-page',
        isLoadingMore: false,
        loadMoreFailed: false,
    });
});

it('does not let a stale session failure clear the new cursor or finish its pending page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    useExperimentsConfigStore.setState({ status: 'ready', experimentsEnabled: true });
    useAppSettingsStore.setState({ videoProvider: 'tiktok' });
    localStorage.setItem('vkara_device_id', 'search-device');
    const stale = Promise.withResolvers<Response>();
    const current = Promise.withResolvers<Response>();
    fetchResponse
        .mockResolvedValueOnce(Response.json({ items: [song], cursor: '10', searchId: 'old' }))
        .mockReturnValueOnce(stale.promise)
        .mockResolvedValueOnce(
            Response.json({ items: [secondSong], cursor: '20', searchId: 'new' }),
        )
        .mockReturnValueOnce(current.promise);

    await search().performSearch('old song');
    const oldPage = search().loadMore();
    await search().performSearch('new song');
    const newPage = search().loadMore();

    stale.resolve(Response.json({ error: 'Session expired' }, { status: 410 }));
    await oldPage;

    expect(search()).toMatchObject({
        searchResults: [secondSong],
        nextToken: '20',
        tiktokSearchId: 'new',
        isLoadingMore: true,
        loadMoreFailed: false,
    });

    current.resolve(Response.json({ items: [song], cursor: '30' }));
    await newPage;
    expect(search()).toMatchObject({
        searchResults: [secondSong, song],
        nextToken: '30',
        tiktokSearchId: 'new',
        isLoadingMore: false,
        loadMoreFailed: false,
    });
});

it('does not reopen cleared suggestions when a pending response arrives', async () => {
    const stale = Promise.withResolvers<Response>();
    fetchResponse.mockReturnValueOnce(stale.promise);
    const pending = search().fetchSuggestions('first');
    expect(search().isLoadingSuggestions).toBe(true);

    search().clearSuggestions();
    expect(fetchResponse.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    stale.resolve(Response.json(['first stale suggestion']));
    await pending;
    expect(search()).toMatchObject({ suggestions: [], isLoadingSuggestions: false });

    fetchResponse.mockResolvedValueOnce(Response.json(['second fresh suggestion']));
    await search().fetchSuggestions('second');
    expect(search()).toMatchObject({
        suggestions: ['second fresh suggestion'],
        isLoadingSuggestions: false,
    });
});

it('maps TikTok cursors and session IDs, deduplicates pages, and refreshes an expired session', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    useExperimentsConfigStore.setState({ status: 'ready', experimentsEnabled: true });
    useAppSettingsStore.setState({ videoProvider: 'tiktok' });
    localStorage.setItem('vkara_device_id', 'search-device');
    search().setIsKaraoke(true);
    fetchResponse.mockResolvedValueOnce(
        Response.json({ items: [song], cursor: '20', searchId: 'session-a' }),
    );

    await search().performSearch(' duet ');
    expect(search()).toMatchObject({ nextToken: '20', tiktokSearchId: 'session-a' });
    expect(fetchResponse).toHaveBeenNthCalledWith(
        1,
        'https://api.example.test/tiktok/search',
        expect.objectContaining({
            body: JSON.stringify({ query: 'karaoke duet', deviceId: 'search-device' }),
        }),
    );

    const page = Promise.withResolvers<Response>();
    fetchResponse.mockReturnValueOnce(page.promise);
    const loadingPage = search().loadMore();
    await search().loadMore();
    expect(fetchResponse).toHaveBeenCalledTimes(2);
    expect(fetchResponse).toHaveBeenLastCalledWith(
        'https://api.example.test/tiktok/search',
        expect.objectContaining({
            body: JSON.stringify({
                query: 'karaoke duet',
                deviceId: 'search-device',
                cursor: 20,
                searchId: 'session-a',
            }),
        }),
    );
    page.resolve(Response.json({ items: [song, secondSong], cursor: '40' }));
    await loadingPage;
    expect(search()).toMatchObject({
        searchResults: [song, secondSong],
        nextToken: '40',
        tiktokSearchId: 'session-a',
        isLoadingMore: false,
    });

    fetchResponse.mockResolvedValueOnce(
        Response.json({ error: 'Session expired' }, { status: 410 }),
    );
    await search().loadMore();
    expect(search()).toMatchObject({
        searchResults: [song, secondSong],
        nextToken: null,
        tiktokSearchId: null,
        loadMoreFailed: true,
        isLoadingMore: false,
    });

    fetchResponse.mockResolvedValueOnce(
        Response.json({ items: [secondSong], cursor: '5', searchId: 'session-b' }),
    );
    await search().refreshSearch();
    expect(fetchResponse.mock.calls[3]?.[1]?.body).toBe(
        JSON.stringify({ query: 'karaoke duet', deviceId: 'search-device' }),
    );
    expect(search()).toMatchObject({
        searchResults: [secondSong],
        nextToken: '5',
        tiktokSearchId: 'session-b',
        loadMoreFailed: false,
    });
});

it('persists only the karaoke preference, not the query, results, or continuation', async () => {
    search().setIsKaraoke(true);
    fetchResponse.mockResolvedValueOnce(Response.json({ items: [song], continuation: 'page-2' }));
    await search().performSearch('first song');
    expect(search()).toMatchObject({ searchResults: [song], nextToken: 'page-2' });

    const saved = localStorage.getItem('search-store');
    expect(JSON.parse(saved ?? 'null')).toEqual({ state: { isKaraoke: true }, version: 1 });
    if (saved === null) throw new Error('Search preferences were not persisted');
    useSearchStore.setState(useSearchStore.getInitialState(), true);
    localStorage.setItem('search-store', saved);
    await useSearchStore.persist.rehydrate();

    expect(search()).toMatchObject({
        isKaraoke: true,
        searchQuery: '',
        searchResults: [],
        nextToken: null,
        tiktokSearchId: null,
    });
});

it('keeps the page token through a transient failure and retries exactly once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const page = Promise.withResolvers<Response>();
    fetchResponse
        .mockResolvedValueOnce(Response.json({ items: [song], continuation: 'retryable-page' }))
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockReturnValueOnce(page.promise);
    await search().performSearch('duet');
    await search().retryLoadMore();
    expect(fetchResponse).toHaveBeenCalledTimes(1);
    await search().loadMore();
    expect(search()).toMatchObject({
        searchResults: [song],
        nextToken: 'retryable-page',
        loadMoreFailed: true,
        isLoadingMore: false,
    });
    const retry = search().retryLoadMore();
    await search().retryLoadMore();
    await search().refreshSearch();
    expect(fetchResponse).toHaveBeenCalledTimes(3);
    expect(fetchResponse.mock.calls[2]?.[1]?.body).toBe(
        JSON.stringify({ query: 'duet', continuation: 'retryable-page' }),
    );
    page.resolve(Response.json({ items: [song, secondSong], continuation: null }));
    await retry;
    expect(search()).toMatchObject({
        searchResults: [song, secondSong],
        nextToken: null,
        loadMoreFailed: false,
        isLoadingMore: false,
    });
});

it('clears an in-flight search on blank input and exposes only a genuine first-page outage', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchResponse.mockImplementationOnce(
        (_url, init) =>
            new Promise((_resolve, reject) => {
                init?.signal?.addEventListener('abort', () =>
                    reject(new DOMException('Canceled', 'AbortError')),
                );
            }),
    );
    const pending = search().performSearch('cancel this');
    await search().performSearch('   ');
    await pending;
    expect(search()).toMatchObject({
        searchQuery: '',
        searchResults: [],
        error: null,
        isLoading: false,
    });
    expect(fetchResponse).toHaveBeenCalledTimes(1);

    fetchResponse.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await search().performSearch('real failure');
    expect(search()).toMatchObject({
        searchQuery: 'real failure',
        searchResults: [],
        error: 'Failed to fetch results',
        isLoading: false,
    });
});

it('shows matching history without a request for short inputs and clears suggestions after an outage', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    usePersonalizationStore.getState().recordSearch('first song', false);
    await search().fetchSuggestions('  ');
    expect(search().suggestions).toEqual(['first song']);
    await search().fetchSuggestions(' f ');
    expect(search().suggestions).toEqual(['first song']);
    expect(fetchResponse).not.toHaveBeenCalled();
    fetchResponse.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await search().fetchSuggestions('first');
    expect(search()).toMatchObject({ suggestions: [], isLoadingSuggestions: false });
});
