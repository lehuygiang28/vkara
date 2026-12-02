import { describe, expect, it } from 'vitest';

import { shouldRecordSearch } from '../src/lib/record-search';

const ready = {
    fetchedAfterMount: true,
    pageCount: 1,
    trimmed: 'son tung',
    dataUpdatedAt: 10,
    recordedAt: null as number | null,
};

describe('shouldRecordSearch', () => {
    it('records a fetch once, then again when a later fetch finishes', () => {
        expect(shouldRecordSearch(ready)).toBe(true);
        expect(shouldRecordSearch({ ...ready, recordedAt: 10 })).toBe(false);
        expect(shouldRecordSearch({ ...ready, recordedAt: 10, dataUpdatedAt: 20 })).toBe(true);
        expect(shouldRecordSearch({ ...ready, fetchedAfterMount: false })).toBe(false);
        expect(shouldRecordSearch({ ...ready, pageCount: 0 })).toBe(false);
        expect(shouldRecordSearch({ ...ready, trimmed: '' })).toBe(false);
    });
});
