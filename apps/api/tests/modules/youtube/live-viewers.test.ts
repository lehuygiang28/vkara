import { afterEach, expect, it, vi } from 'vitest';
import type { Client, VideoCompact } from 'youtubei';
import { prefetchLiveViewerCounts } from '@/modules/youtube/live-viewers';
import { resolveItemViews } from '@/modules/youtube/resolve-item-views';

const compact = (id: string, isLive: boolean, viewCount = 0) =>
    ({ id, isLive, duration: isLive ? 0 : 215, viewCount }) as VideoCompact;

afterEach(() => vi.useRealTimers());

it('prefetches live streams only and refreshes a cached count after 30 seconds', async () => {
    vi.useFakeTimers();
    const post = vi.fn().mockResolvedValueOnce({ data: { videoDetails: { viewCount: '721' } } })
        .mockResolvedValueOnce({ data: { microformat: { playerMicroformatRenderer: { viewCount: '818' } } } });
    const client = { http: { post } } as unknown as Client;
    const live = compact('liveStreamA', true);
    const archive = compact('archiveSong', false, 42);
    const metadata = { viewCountByVideoId: new Map([[live.id, 25], [archive.id, 67]]) };
    expect(await prefetchLiveViewerCounts(client, [archive])).toEqual(new Map());
    const counts = await prefetchLiveViewerCounts(client, [archive, live, live]);
    expect(counts).toEqual(new Map([[live.id, 721]]));
    expect(await resolveItemViews(client, live, metadata, counts)).toBe(721);
    expect(await resolveItemViews(client, archive, metadata, counts)).toBe(67);
    expect(await resolveItemViews(client, archive, { viewCountByVideoId: new Map() })).toBe(42);
    vi.advanceTimersByTime(29_999);
    expect(await prefetchLiveViewerCounts(client, [live])).toEqual(counts);
    expect(post.mock.calls).toEqual([['/youtubei/v1/player', { data: { videoId: live.id } }]]);
    vi.advanceTimersByTime(1);
    expect(await prefetchLiveViewerCounts(client, [live])).toEqual(new Map([[live.id, 818]]));
});

it('leaves unavailable streams out of prefetch and retries missing counts on demand', async () => {
    const post = vi.fn().mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce({ data: { playabilityStatus: { status: 'LIVE_STREAM_OFFLINE' } } })
        .mockResolvedValueOnce({ data: { videoDetails: { viewCount: '93' } } });
    const client = { http: { post } } as unknown as Client;
    const live = compact('liveStreamB', true);
    const counts = await prefetchLiveViewerCounts(client, [live]);
    expect(counts.size).toBe(0);
    const metadata = { viewCountByVideoId: new Map<string, number>() };
    expect(await resolveItemViews(client, live, metadata, counts)).toBe(0);
    expect(await resolveItemViews(client, live, metadata, counts)).toBe(93);
});
