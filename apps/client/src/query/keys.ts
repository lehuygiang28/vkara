export const queryKeys = {
    config: ['config'] as const,
    suggestions: (query: string) => ['suggestions', query] as const,
    playlist: (listId: string, videoLimit: number | null, fetchAll: boolean) =>
        ['playlist', listId, videoLimit, fetchAll] as const,
    search: (provider: 'youtube' | 'tiktok', query: string, isKaraoke: boolean) =>
        ['search', provider, query, isKaraoke] as const,
    related: (videoId: string, continuation: string | null) =>
        ['related', videoId, continuation] as const,
    browseSearch: (query: string, isKaraoke: boolean, continuation: string | null) =>
        ['browse-search', query, isKaraoke, continuation] as const,
    embed: (videoIds: readonly string[]) => ['embed', videoIds.join(',')] as const,
};
