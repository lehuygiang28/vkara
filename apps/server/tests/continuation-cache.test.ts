import { describe, expect, it } from 'vitest';

import { advancePage, rememberPage } from '../src/continuation-cache';

describe('rememberPage', () => {
    it('ignores a page that has no continuation token', () => {
        const pages = new Map<string, string>();

        rememberPage(pages, null, 'page', 2);

        expect(pages.size).toBe(0);
    });

    it('evicts the oldest page once the cap is passed', () => {
        const pages = new Map<string, string>();

        rememberPage(pages, 'a', 'page-a', 2);
        rememberPage(pages, 'b', 'page-b', 2);
        rememberPage(pages, 'c', 'page-c', 2);

        expect([...pages.keys()]).toEqual(['b', 'c']);
    });

    it('keeps a repeated token as the newest page', () => {
        const pages = new Map<string, string>();

        rememberPage(pages, 'a', 'page-a', 2);
        rememberPage(pages, 'b', 'page-b', 2);
        rememberPage(pages, 'a', 'page-a-again', 2);
        rememberPage(pages, 'c', 'page-c', 2);

        expect([...pages.keys()]).toEqual(['a', 'c']);
        expect(pages.get('a')).toBe('page-a-again');
    });
});

describe('advancePage', () => {
    it('replaces the used token with the next token', () => {
        const pages = new Map<string, string>([['old', 'page']]);

        advancePage(pages, 'old', 'page', 'new', 2);

        expect(pages.has('old')).toBe(false);
        expect(pages.get('new')).toBe('page');
    });

    it('drops the used token when the next page is the last one', () => {
        const pages = new Map<string, string>([['old', 'page']]);

        advancePage(pages, 'old', 'page', null, 2);

        expect(pages.size).toBe(0);
    });
});
