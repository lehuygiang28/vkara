import { describe, expect, it } from 'vitest';

import { shouldRecordSearch } from '../src/lib/record-search';

describe('shouldRecordSearch', () => {
    it('records a search only after this mount fetched a page', () => {
        expect(
            shouldRecordSearch({ fetchedAfterMount: true, pageCount: 1, trimmed: 'son tung' }),
        ).toBe(true);
        expect(
            shouldRecordSearch({ fetchedAfterMount: false, pageCount: 1, trimmed: 'son tung' }),
        ).toBe(false);
        expect(
            shouldRecordSearch({ fetchedAfterMount: true, pageCount: 0, trimmed: 'son tung' }),
        ).toBe(false);
        expect(shouldRecordSearch({ fetchedAfterMount: true, pageCount: 1, trimmed: '' })).toBe(
            false,
        );
    });
});
