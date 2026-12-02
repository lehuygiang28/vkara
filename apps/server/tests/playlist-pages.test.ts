import { describe, expect, it } from 'vitest';

import { collectPages } from '../src/playlist-pages';

describe('collectPages', () => {
    it('reads one page when no limit asks for more', async () => {
        const calls: Array<string | null> = [];
        const items = await collectPages(async (continuation) => {
            calls.push(continuation);
            return { items: ['a', 'b'], continuation: 'next' };
        });

        expect(items).toEqual(['a', 'b']);
        expect(calls).toEqual([null]);
    });

    it('stops at the requested limit', async () => {
        const items = await collectPages(
            async () => ({ items: ['a', 'b', 'c'], continuation: null }),
            { limit: 1 },
        );

        expect(items).toEqual(['a']);
    });

    it('follows the continuation until the limit is filled', async () => {
        const calls: Array<string | null> = [];
        const items = await collectPages(
            async (continuation) => {
                calls.push(continuation);
                if (!continuation) return { items: ['a', 'b'], continuation: 'page-2' };
                return { items: ['c', 'd'], continuation: null };
            },
            { limit: 3 },
        );

        expect(items).toEqual(['a', 'b', 'c']);
        expect(calls).toEqual([null, 'page-2']);
    });

    it('stops a full read at the page cap', async () => {
        let pages = 0;
        const items = await collectPages(
            async () => {
                pages += 1;
                return { items: ['x'], continuation: 'more' };
            },
            { fetchAll: true, maxPages: 2 },
        );

        expect(pages).toBe(2);
        expect(items).toEqual(['x', 'x']);
    });
});
