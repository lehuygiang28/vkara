import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    tiktok: false,
    searchYoutube: vi.fn(),
    searchTikTok: vi.fn(),
}));

vi.mock('@/lib/video-provider', () => ({
    isTikTokProviderActive: () => mocks.tiktok,
}));
vi.mock('@/services/youtube-api', () => ({ searchYoutube: mocks.searchYoutube }));
vi.mock('@/services/tiktok-api', () => ({ searchTikTok: mocks.searchTikTok }));
vi.mock('@/store/personalizationStore', () => ({
    getPersonalizationProfile: () => ({ searchHistory: [], channelScores: {}, recentVideos: [] }),
}));
const roomState = vi.hoisted(() => ({
    historyQueue: [] as Array<{ id: string; title: string; channels: unknown[] }>,
}));

vi.mock('@/store/youtubeStore', () => ({
    useYouTubeStore: { getState: () => ({ room: { historyQueue: roomState.historyQueue } }) },
}));
const rankVideos = vi.hoisted(() =>
    vi.fn((items: Array<{ id: string; title?: string }>) =>
        items.map((item) => ({ ...item, title: 'personalized' })),
    ),
);

vi.mock('@vkara/personalization', () => ({
    rankVideos,
}));

import {
    canLoadMoreSearchPages,
    searchFirstPage,
    searchNextPage,
    supportsSearchSuggestions,
} from '@/lib/search-providers';

describe('search providers', () => {
    beforeEach(() => {
        roomState.historyQueue = [];
        mocks.tiktok = false;
        mocks.searchYoutube.mockReset();
        mocks.searchTikTok.mockReset();
        mocks.searchYoutube.mockResolvedValue({ items: [{ id: 'yt-1' }], continuation: 'next' });
        mocks.searchTikTok.mockImplementation(async ({ continuation }: { continuation?: string }) => ({
            items: [{ id: continuation ? 'tt-2' : 'tt-1' }],
            continuation: continuation ? null : 'more',
            searchId: 'session-1',
        }));
    });

    it('searches YouTube and personalizes results', async () => {
        roomState.historyQueue = [{ id: 'hist-1', title: 'Past song', channels: [] }];
        const result = await searchFirstPage({
            query: 'karaoke',
            isKaraoke: true,
            signal: new AbortController().signal,
        });

        expect(mocks.searchYoutube).toHaveBeenCalledOnce();
        expect(rankVideos).toHaveBeenCalledWith(
            [{ id: 'yt-1' }],
            { searchHistory: [], channelScores: {}, recentVideos: [] },
            {
                query: 'karaoke',
                isKaraoke: true,
                roomHistory: [{ id: 'hist-1', title: 'Past song', channels: [] }],
            },
        );
        expect(result).toEqual({
            items: [{ id: 'yt-1', title: 'personalized' }],
            continuation: 'next',
            searchId: null,
        });
        expect(supportsSearchSuggestions()).toBe(true);
        expect(canLoadMoreSearchPages({ tiktokSearchId: null })).toBe(true);
    });

    it('loads the next YouTube page and deduplicates ids', async () => {
        mocks.searchYoutube.mockResolvedValueOnce({
            items: [{ id: 'yt-1' }, { id: 'yt-2' }],
            continuation: null,
        });

        const next = await searchNextPage({
            query: 'karaoke',
            isKaraoke: true,
            continuation: 'page-2',
            existingIds: new Set(['yt-1']),
            tiktokSearchId: null,
        });

        expect(mocks.searchYoutube).toHaveBeenCalledWith({
            query: 'karaoke',
            isKaraoke: true,
            continuation: 'page-2',
        });
        expect(next.items).toEqual([{ id: 'yt-2', title: 'personalized' }]);
    });

    it('searches TikTok when that provider is active', async () => {
        mocks.tiktok = true;

        const first = await searchFirstPage({
            query: 'mix',
            isKaraoke: false,
            signal: new AbortController().signal,
        });
        expect(mocks.searchTikTok).toHaveBeenCalledOnce();
        expect(first.searchId).toBe('session-1');

        const next = await searchNextPage({
            query: 'mix',
            isKaraoke: false,
            continuation: 'more',
            existingIds: new Set(['tt-1']),
            tiktokSearchId: 'session-1',
        });
        expect(next.items).toEqual([{ id: 'tt-2' }]);
        expect(canLoadMoreSearchPages({ tiktokSearchId: 'session-1' })).toBe(true);
        expect(canLoadMoreSearchPages({ tiktokSearchId: null })).toBe(false);
    });
});