import { describe, expect, it } from 'vitest';

import { nextSearchCursor } from '../src/query/search-cursor';

describe('nextSearchCursor', () => {
    it('stops when a YouTube page has no continuation', () => {
        expect(
            nextSearchCursor('youtube', { continuation: null, searchId: null }),
        ).toBeUndefined();
    });

    it('keeps the YouTube continuation for the next page', () => {
        expect(nextSearchCursor('youtube', { continuation: 'page-2', searchId: null })).toEqual({
            continuation: 'page-2',
            searchId: null,
        });
    });

    it('stops a TikTok page that has no session id', () => {
        expect(
            nextSearchCursor('tiktok', { continuation: '10', searchId: null }),
        ).toBeUndefined();
    });

    it('carries the TikTok session id with the cursor', () => {
        expect(nextSearchCursor('tiktok', { continuation: '10', searchId: 'session' })).toEqual({
            continuation: '10',
            searchId: 'session',
        });
    });
});
