export function shouldRecordSearch(input: {
    fetchedAfterMount: boolean;
    pageCount: number;
    trimmed: string;
}): boolean {
    return input.fetchedAfterMount && input.pageCount > 0 && input.trimmed.length > 0;
}
