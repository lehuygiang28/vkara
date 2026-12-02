export type Page<T> = {
    items: T[];
    continuation: string | null;
};

export async function collectPages<T>(
    load: (continuation: string | null) => Promise<Page<T>>,
    options?: { limit?: number; fetchAll?: boolean; maxPages?: number },
): Promise<T[]> {
    const fetchAll = options?.fetchAll === true;
    const limit = options?.limit ?? (fetchAll ? 200 : undefined);
    const maxPages = options?.maxPages ?? (limit === undefined ? 1 : 5);
    const items: T[] = [];
    let continuation: string | null = null;

    for (let page = 0; page < maxPages; page += 1) {
        const loaded = await load(continuation);
        items.push(...loaded.items);
        if (limit !== undefined && items.length >= limit) return items.slice(0, limit);
        if (!loaded.continuation) return items;
        if (!fetchAll && options?.limit === undefined) return items;
        continuation = loaded.continuation;
    }

    return limit !== undefined ? items.slice(0, limit) : items;
}
