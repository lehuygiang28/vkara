import { describe, expect, it } from 'vitest';

import { parsePlaylistId } from '@/components/player/idle-background/playlist-url';

const listId = 'PL_idle-123456789';

describe('parsePlaylistId', () => {
    it.each([
        `  https://www.youtube.com/playlist?list=${listId}  `,
        `https://youtube.com/watch?v=abcdefghijk&list=${listId}`,
        `https://youtu.be/abcdefghijk?list=${listId}`,
        `https://music.youtube.com/playlist?list=${listId}`,
        `http://m.youtube.com/playlist?list=${listId}`,
        `https://youtube-nocookie.com/playlist?list=${listId}`,
        `https://www.youtube-nocookie.com/playlist?list=${listId}`,
    ])('extracts the playlist ID from %s', (input) => {
        expect(parsePlaylistId(input)).toBe(listId);
    });

    it.each([10, 64])('accepts a playlist ID of length %i', (length) => {
        const id = 'a'.repeat(length);
        expect(parsePlaylistId(`https://youtube.com/playlist?list=${id}`)).toBe(id);
    });

    it.each([
        ['another host', `https://evil.com/?list=${listId}`],
        ['a lookalike host', `https://youtube.com.evil.com/?list=${listId}`],
        ['a non-HTTP(S) URL', `ftp://www.youtube.com/playlist?list=${listId}`],
        ['a missing list parameter', 'https://www.youtube.com/watch?v=abcdefghijk'],
        ['an empty list parameter', 'https://www.youtube.com/playlist?list='],
        ['a list ID with invalid characters', `https://www.youtube.com/playlist?list=${listId}%21`],
        ['a short list ID', 'https://www.youtube.com/playlist?list=123456789'],
        ['a long list ID', `https://www.youtube.com/playlist?list=${'a'.repeat(65)}`],
        ['a bare ID', listId],
        ['an empty string', ''],
        ['whitespace', ' \t '],
        ['null', null],
        ['undefined', undefined],
        ['garbage', 'not a URL'],
    ] as const)('rejects %s', (_description, input) => {
        expect(parsePlaylistId(input)).toBeNull();
    });
});
