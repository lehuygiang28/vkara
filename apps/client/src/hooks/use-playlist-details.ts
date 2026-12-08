import { useQuery } from '@tanstack/react-query';
import type { PlaylistDetailsResponse } from '@vkara/youtube';

import { queryKeys } from '@/query/keys';
import { fetchPlaylistDetails } from '@/services/youtube-api';

type UsePlaylistDetailsOptions = {
    videoLimit?: number;
    fetchAll?: boolean;
};

export function usePlaylistDetails(listId: string, options?: UsePlaylistDetailsOptions) {
    const videoLimit = options?.videoLimit;
    const fetchAll = options?.fetchAll ?? false;
    const query = useQuery({
        queryKey: queryKeys.playlist(listId, videoLimit ?? null, fetchAll),
        enabled: listId.length > 0,
        staleTime: 10 * 60_000,
        queryFn: ({ signal }) => fetchPlaylistDetails(listId, { videoLimit, fetchAll }, signal),
    });

    let error: string | undefined;
    if (query.error instanceof Error) {
        error = query.error.message;
    } else if (query.error) {
        error = 'Failed to load playlist';
    }

    return {
        details: query.data as PlaylistDetailsResponse | undefined,
        error,
        isLoading: listId.length > 0 && query.isLoading,
    };
}
