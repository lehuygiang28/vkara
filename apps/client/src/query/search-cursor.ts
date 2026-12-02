export type SearchCursor = {
    continuation: string;
    searchId: string | null;
};

export function nextSearchCursor(
    provider: 'youtube' | 'tiktok',
    page: { continuation: string | null; searchId: string | null },
): SearchCursor | undefined {
    if (!page.continuation) return undefined;
    if (provider === 'tiktok' && !page.searchId) return undefined;
    return { continuation: page.continuation, searchId: page.searchId };
}
