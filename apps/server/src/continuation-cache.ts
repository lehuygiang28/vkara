export const CONTINUATION_CAP = 200;

export function rememberPage<T>(
    pages: Map<string, T>,
    token: string | null,
    page: T,
    cap = CONTINUATION_CAP,
): void {
    if (!token) return;
    if (pages.has(token)) pages.delete(token);
    pages.set(token, page);
    while (pages.size > cap) {
        const oldest = pages.keys().next().value;
        if (oldest === undefined) return;
        pages.delete(oldest);
    }
}

export function advancePage<T>(
    pages: Map<string, T>,
    previous: string,
    page: T,
    nextToken: string | null,
    cap = CONTINUATION_CAP,
): void {
    if (previous !== nextToken) pages.delete(previous);
    rememberPage(pages, nextToken, page, cap);
}
