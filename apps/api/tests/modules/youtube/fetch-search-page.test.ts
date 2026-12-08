import { Client } from 'youtubei';
import { beforeEach, expect, it, vi } from 'vitest';
import {
    fetchSearchContinuationPage,
    fetchSearchInitialPage,
} from '@/modules/youtube/fetch-search-page';

const postInnertube = vi.hoisted(() => vi.fn());
vi.mock('@/modules/youtube/innertube-post', () => ({ postInnertube }));
const client = new Client();

beforeEach(() => {
    postInnertube.mockReset();
});

it('reports zero results when the provider returns no initial search data', async () => {
    postInnertube.mockResolvedValue({ data: null });

    const page = await fetchSearchInitialPage(client, 'karaoke');
    expect(page.items).toEqual([]);
    expect(page.continuation).toBeUndefined();
    expect(page.searchResult.estimatedResults).toBe(0);
    expect(postInnertube).toHaveBeenCalledExactlyOnceWith(client, '/youtubei/v1/search', {
        query: 'karaoke',
        params: expect.any(String),
    });
});

it('returns an exhausted page when a continuation cannot be fetched without a saved result', async () => {
    postInnertube.mockRejectedValue(new Error('Provider unavailable'));

    const page = await fetchSearchContinuationPage(client, 'expired');
    expect(page.items).toEqual([]);
    expect(page.continuation).toBeNull();
    expect(page.searchResult).toMatchObject({ items: [], continuation: null, estimatedResults: 0 });
    expect(postInnertube).toHaveBeenCalledExactlyOnceWith(client, '/youtubei/v1/search', {
        continuation: 'expired',
    });
});
