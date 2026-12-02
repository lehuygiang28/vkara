export function shouldRecordSearch(input: {
    fetchedAfterMount: boolean;
    pageCount: number;
    trimmed: string;
    key: string;
    dataUpdatedAt: number;
    recordedKey: string | null;
    recordedAt: number | null;
}): boolean {
    if (!input.fetchedAfterMount || input.pageCount === 0 || input.trimmed.length === 0) {
        return false;
    }
    return input.recordedKey !== input.key || input.recordedAt !== input.dataUpdatedAt;
}
