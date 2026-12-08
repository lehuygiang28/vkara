import { useEffect, useMemo, useRef } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { blendSuggestions } from '@vkara/personalization';
import type { YouTubeVideo } from '@vkara/youtube';

import { useExperimentsEnabled } from '@/lib/experiments';
import { shouldRecordSearch } from '@/lib/record-search';
import { queryKeys } from '@/query/keys';
import { nextSearchCursor, type SearchCursor } from '@/query/search-cursor';
import { searchFirstPage, searchNextPage, type SearchPageResult } from '@/lib/search-providers';
import { getYoutubeSuggestions } from '@/services/youtube-api';
import { useAppSettingsStore } from '@/store/appSettingsStore';
import { usePersonalizationStore } from '@/store/personalizationStore';
import { useSearchStore } from '@/store/searchStore';

const MIN_SUGGESTION_QUERY_LENGTH = 2;

function useActiveVideoProvider(): 'youtube' | 'tiktok' {
    const experiments = useExperimentsEnabled();
    const videoProvider = useAppSettingsStore((state) => state.videoProvider);
    return experiments && videoProvider === 'tiktok' ? 'tiktok' : 'youtube';
}

function pagesToVideos(pages: SearchPageResult[] | undefined): YouTubeVideo[] {
    if (!pages) return [];
    const seen = new Set<string>();
    const videos: YouTubeVideo[] = [];
    for (const page of pages) {
        for (const video of page.items) {
            if (seen.has(video.id)) continue;
            seen.add(video.id);
            videos.push(video);
        }
    }
    return videos;
}

export function useSearchResults() {
    const searchQuery = useSearchStore((state) => state.searchQuery);
    const isKaraoke = useSearchStore((state) => state.isKaraoke);
    const provider = useActiveVideoProvider();
    const trimmed = searchQuery.trim();

    const query = useInfiniteQuery({
        queryKey: queryKeys.search(provider, trimmed, isKaraoke),
        enabled: trimmed.length > 0,
        staleTime: 5 * 60_000,
        gcTime: 30 * 60_000,
        initialPageParam: null as SearchCursor | null,
        queryFn: ({ pageParam, signal }) => {
            if (!pageParam) {
                return searchFirstPage({ query: trimmed, isKaraoke, signal });
            }
            return searchNextPage({
                query: trimmed,
                isKaraoke,
                continuation: pageParam.continuation,
                existingIds: new Set(),
                tiktokSearchId: pageParam.searchId,
                signal,
            });
        },
        getNextPageParam: (last) => nextSearchCursor(provider, last),
    });

    const recorded = useRef<{ key: string; at: number } | null>(null);
    const searchKey = `${provider}:${trimmed}:${isKaraoke}`;
    useEffect(() => {
        if (
            !shouldRecordSearch({
                fetchedAfterMount: query.isFetchedAfterMount,
                pageCount: query.data?.pages.length ?? 0,
                trimmed,
                key: searchKey,
                dataUpdatedAt: query.dataUpdatedAt,
                recordedKey: recorded.current?.key ?? null,
                recordedAt: recorded.current?.at ?? null,
            })
        ) {
            return;
        }
        recorded.current = { key: searchKey, at: query.dataUpdatedAt };
        usePersonalizationStore.getState().recordSearch(trimmed, isKaraoke);
    }, [
        isKaraoke,
        provider,
        query.data,
        query.dataUpdatedAt,
        query.isFetchedAfterMount,
        searchKey,
        trimmed,
    ]);

    const searchResults = useMemo(() => pagesToVideos(query.data?.pages), [query.data]);
    const firstPageFailed = query.isError && searchResults.length === 0;

    return {
        searchResults: trimmed.length > 0 ? searchResults : [],
        isLoading: trimmed.length > 0 && query.isLoading,
        isLoadingMore: query.isFetchingNextPage,
        error: firstPageFailed ? 'Failed to fetch results' : null,
        loadMoreFailed: query.isFetchNextPageError,
        hasMore: Boolean(query.hasNextPage),
        loadMore: () => query.fetchNextPage(),
        refreshSearch: () => query.refetch(),
    };
}

export function useSearchSuggestions(input: string, localQueries: string[]) {
    const provider = useActiveVideoProvider();
    const trimmed = input.trim();
    const remoteEnabled = provider === 'youtube' && trimmed.length >= MIN_SUGGESTION_QUERY_LENGTH;

    const query = useQuery({
        queryKey: queryKeys.suggestions(trimmed),
        enabled: remoteEnabled,
        staleTime: 5 * 60_000,
        placeholderData: keepPreviousData,
        queryFn: ({ signal }) => getYoutubeSuggestions(trimmed, signal),
    });

    return {
        suggestions: blendSuggestions(
            localQueries,
            remoteEnabled ? (query.data ?? []) : [],
            trimmed,
        ),
        isLoadingSuggestions: query.isFetching,
    };
}
