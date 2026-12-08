import { describe, expect, it } from 'vitest';

import { shouldRecordSearch } from '../src/lib/record-search';

const ready = {
    fetchedAfterMount: true,
    pageCount: 1,
    trimmed: 'son tung',
    key: 'youtube:son tung:false',
    dataUpdatedAt: 10,
    recordedKey: null as string | null,
    recordedAt: null as number | null,
};

describe('shouldRecordSearch', () => {
    it('records each query and each later fetch once', () => {
        expect(shouldRecordSearch(ready)).toBe(true);
        const recorded = { ...ready, recordedKey: ready.key, recordedAt: 10 };
        expect(shouldRecordSearch(recorded)).toBe(false);
        expect(shouldRecordSearch({ ...recorded, dataUpdatedAt: 20 })).toBe(true);
        expect(shouldRecordSearch({ ...recorded, key: 'youtube:khac:false' })).toBe(true);
        expect(shouldRecordSearch({ ...ready, fetchedAfterMount: false })).toBe(false);
        expect(shouldRecordSearch({ ...ready, pageCount: 0 })).toBe(false);
        expect(shouldRecordSearch({ ...ready, trimmed: '' })).toBe(false);
    });
});
