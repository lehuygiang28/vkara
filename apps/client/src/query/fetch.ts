import type { YouTubeVideo } from '@vkara/youtube';

import { queryClient } from '@/query/client';
import { queryKeys } from '@/query/keys';
import { checkEmbeddableStatus, getRelatedVideos, searchYoutube } from '@/services/youtube-api';

function fetchCached<T>(
    queryKey: readonly unknown[],
    queryFn: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
    staleTime = 60_000,
): Promise<T> {
    if (signal?.aborted) {
        return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'));
    }

    const cancel = () => {
        void queryClient.cancelQueries({ queryKey });
    };
    signal?.addEventListener('abort', cancel);

    return queryClient
        .fetchQuery({
            queryKey,
            staleTime,
            queryFn: ({ signal: querySignal }) => queryFn(querySignal),
        })
        .finally(() => {
            signal?.removeEventListener('abort', cancel);
        });
}

export function fetchRelatedPage(
    videoId: string,
    continuation: string | null,
    signal?: AbortSignal,
): Promise<{ items: YouTubeVideo[]; continuation: string | null }> {
    return fetchCached(
        queryKeys.related(videoId, continuation),
        (querySignal) => getRelatedVideos(videoId, continuation, querySignal),
        signal,
        5 * 60_000,
    );
}

export function fetchBrowseSearchPage(
    query: string,
    isKaraoke: boolean,
    continuation: string | null,
    signal?: AbortSignal,
): Promise<{ items: YouTubeVideo[]; continuation: string | null }> {
    return fetchCached(
        queryKeys.browseSearch(query, isKaraoke, continuation),
        (querySignal) =>
            searchYoutube({
                query,
                isKaraoke,
                continuation,
                signal: querySignal,
            }),
        signal,
        5 * 60_000,
    );
}

export function fetchEmbeddableStatus(videoIds: string[], signal?: AbortSignal) {
    const ids = videoIds.slice().sort();
    return fetchCached(
        queryKeys.embed(ids),
        (querySignal) => checkEmbeddableStatus(videoIds, querySignal),
        signal,
        5 * 60_000,
    );
}
