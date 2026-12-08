// @vitest-environment happy-dom
import { createEmptyProfile, recordSearch } from '@vkara/personalization';
import type { YouTubeVideo } from '@vkara/youtube';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useBrowseFeed } from '@/hooks/use-browse-feed';
import { isTikTokProviderActive } from '@/lib/video-provider';
import { getRelatedVideos, searchYoutube } from '@/services/youtube-api';

vi.mock('@/lib/video-provider', () => ({ isTikTokProviderActive: vi.fn() }));
vi.mock('@/services/youtube-api', () => ({ getRelatedVideos: vi.fn(), searchYoutube: vi.fn() }));

const search = vi.mocked(searchYoutube);
const related = vi.mocked(getRelatedVideos);
const emptyProfile = createEmptyProfile();
const emptyRoom = { historyQueue: [] };
const profile = recordSearch(emptyProfile, 'tinh ca', true);
const video = (id: string): YouTubeVideo => ({
    id,
    title: id,
    type: 'video',
    duration: 180,
    duration_formatted: '3:00',
    uploadedAt: '',
    url: `https://www.youtube.com/watch?v=${id}`,
    views: 10,
    channels: [],
    thumbnails: [],
});
const page = (ids: string[] = [], continuation: string | null = null) => ({
    items: ids.map(video),
    continuation,
});

let root: Root;
let feed: ReturnType<typeof useBrowseFeed>;
type FeedArgs = Parameters<typeof useBrowseFeed>;

function Probe({ profile, room }: { profile: FeedArgs[0]; room: FeedArgs[1] }) {
    feed = useBrowseFeed(profile, room);
    return null;
}

async function render(nextProfile = profile, room: FeedArgs[1] = emptyRoom) {
    await act(() => root.render(createElement(Probe, { profile: nextProfile, room })));
}

const videoIds = () => feed.videos.map(({ id }) => id);

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.mocked(isTikTokProviderActive).mockReset().mockReturnValue(false);
    search.mockReset().mockResolvedValue(page());
    related.mockReset().mockResolvedValue(page());
    root = createRoot(document.createElement('div'));
});

afterEach(() => {
    act(() => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it.each(['no sources', 'TikTok'])('leaves the feed idle with %s', async (reason) => {
    const tiktok = reason === 'TikTok';
    vi.mocked(isTikTokProviderActive).mockReturnValue(tiktok);
    await render(tiktok ? profile : emptyProfile);
    await act(() => feed.loadMore());
    if (!tiktok) await act(() => feed.refresh());
    expect(feed).toMatchObject({
        videos: [],
        isLoading: false,
        isLoadingMore: false,
        hasMore: false,
        loadError: false,
    });
    expect(search).not.toHaveBeenCalled();
    expect(related).not.toHaveBeenCalled();
});

it('falls back from empty room recommendations, skips duplicate pages and exhausts the related chain', async () => {
    search
        .mockResolvedValueOnce(page(['first'], 'middle'))
        .mockResolvedValueOnce(page(['first'], 'end'))
        .mockResolvedValueOnce(page(['second']));
    related.mockResolvedValueOnce(page()).mockResolvedValueOnce(page(['first', 'second']));
    await render(profile, { playingNow: video('in-room'), historyQueue: [] });
    expect(related).toHaveBeenCalledExactlyOnceWith('in-room', null);
    expect(search).toHaveBeenCalledExactlyOnceWith({
        query: 'tinh ca',
        isKaraoke: true,
        continuation: null,
        signal: expect.any(AbortSignal),
    });
    expect(videoIds()).toEqual(['first']);

    await act(() => feed.loadMore());
    expect(search.mock.calls.map(([request]) => request.continuation)).toEqual([
        null,
        'middle',
        'end',
    ]);
    expect(videoIds()).toEqual(['first', 'second']);
    expect(feed.hasMore).toBe(true);

    await act(() => feed.loadMore());
    expect(related.mock.lastCall).toEqual(['second', null]);
    expect(videoIds()).toEqual(['first', 'second']);
    expect(feed).toMatchObject({ hasMore: false, loadError: false });
    await act(() => feed.loadMore());
    expect(related).toHaveBeenCalledTimes(2);
});

it('exposes each video id once when one API response repeats it', async () => {
    search.mockResolvedValueOnce(page(['first', 'second', 'first']));
    await render();

    expect(search).toHaveBeenCalledOnce();
    expect(videoIds()).toEqual(['first', 'second']);
});

it('discards an old in-flight response when a new search resets the feed', async () => {
    const stale = Promise.withResolvers<Awaited<ReturnType<typeof searchYoutube>>>();
    const fresh = Promise.withResolvers<Awaited<ReturnType<typeof searchYoutube>>>();
    search.mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise);
    await render();
    expect(feed.isLoading).toBe(true);
    await act(() => feed.refresh());
    expect(search).toHaveBeenCalledOnce();
    await render(recordSearch(emptyProfile, 'blue moon', false));
    expect(search.mock.lastCall?.[0].query).toBe('blue moon');
    await act(() => fresh.resolve(page(['fresh'])));
    await act(() => stale.resolve(page(['stale'], 'old-token')));
    expect(videoIds()).toEqual(['fresh']);
    expect(feed).toMatchObject({ isLoading: false, loadError: false });
});

it('does not start another page while the new initial search is still loading after an old request settles', async () => {
    const stale = Promise.withResolvers<Awaited<ReturnType<typeof searchYoutube>>>();
    const fresh = Promise.withResolvers<Awaited<ReturnType<typeof searchYoutube>>>();
    search.mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise);
    await render();
    await render(recordSearch(emptyProfile, 'blue moon', false));
    await act(() => stale.resolve(page(['stale'])));

    expect(feed.isLoading).toBe(true);
    await act(() => feed.loadMore());
    expect(search).toHaveBeenCalledTimes(2);

    await act(() => fresh.resolve(page(['fresh'])));
    expect(videoIds()).toEqual(['fresh']);
    expect(feed.isLoading).toBe(false);
});

it('bounds pagination when a provider repeatedly returns the same empty continuation', async () => {
    search.mockResolvedValueOnce(page(['first'], 'loop')).mockResolvedValue(page([], 'loop'));
    await render();
    await act(() => feed.loadMore());

    expect(search.mock.calls.map(([request]) => request.continuation)).toEqual([
        null,
        'loop',
        'loop',
        'loop',
        'loop',
        'loop',
        'loop',
    ]);
    expect(videoIds()).toEqual(['first']);
    expect(feed).toMatchObject({ isLoadingMore: false, loadError: false });
});

it('retains videos and the continuation after an error, then retries and refreshes', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof searchYoutube>>>();
    search
        .mockResolvedValueOnce(page(['first'], 'next'))
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValueOnce(page(['second']))
        .mockResolvedValueOnce(page(['first']));
    await render();
    await act(() => {
        feed.loadMore();
        feed.loadMore();
    });
    expect(feed).toMatchObject({ isLoading: false, isLoadingMore: true });
    expect(search).toHaveBeenCalledTimes(2);
    const failure = new Error('offline');
    await act(() => pending.reject(failure));
    expect(warn).toHaveBeenCalledWith('Browse feed source failed:', expect.anything(), failure);
    expect(feed).toMatchObject({ isLoadingMore: false, hasMore: true, loadError: true });
    expect(videoIds()).toEqual(['first']);

    await act(() => feed.loadMore());
    expect(feed.loadError).toBe(false);
    expect(videoIds()).toEqual(['first', 'second']);
    await act(() => feed.refresh());
    expect(videoIds()).toEqual(['first']);
    expect(search.mock.calls.map(([request]) => request.continuation)).toEqual([
        null,
        'next',
        'next',
        null,
    ]);
});

it('retries an aborted initial request without surfacing an error and stops at an empty feed', async () => {
    search.mockRejectedValueOnce(new DOMException('cancelled', 'AbortError'));
    await render();
    expect(search).toHaveBeenCalledTimes(2);
    expect(feed).toMatchObject({ videos: [], isLoading: false, hasMore: false, loadError: false });
    expect(related).not.toHaveBeenCalled();
});
