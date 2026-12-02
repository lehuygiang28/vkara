export function shouldRecordSearch(input: {
    fetchedAfterMount: boolean;
    pageCount: number;
    trimmed: string;
    dataUpdatedAt: number;
    recordedAt: number | null;
}): boolean {
    if (!input.fetchedAfterMount || input.pageCount === 0 || input.trimmed.length === 0) {
        return false;
    }
    return input.recordedAt !== input.dataUpdatedAt;
}
