import { expect, it } from 'vitest';
import { loadCatalogs, type CuratedPlaylistsFile } from '../src';

const row = { id: 'duets', suggestLocales: ['en'], playlists: [] };

it.each([
    [null, /object/],
    [{ ...row, id: ' ' }, /id/],
    [{ ...row, suggestLocales: [] }, /suggestLocales/],
    [{ ...row, suggestLocales: ['fr'] }, /suggestLocales/],
    [{ ...row, playlists: null }, /playlists array/],
    [{ ...row, playlists: [' '] }, /playlist URL/],
] as const)('rejects malformed catalog row %j', (invalid, reason) => {
    const file = { catalogs: [row, invalid] } as unknown as CuratedPlaylistsFile;
    expect(() => loadCatalogs(file)).toThrow(reason);
});
