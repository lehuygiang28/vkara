import { describe, expect, it } from 'vitest';

import {
    DEFAULT_IDLE_PLAYLIST_URL,
    parseIdlePlaylistUrl,
    resolveIdlePlaylist,
} from '@/modules/idle-playlist';

const defaultSource = { type: 'playlist', listId: 'PLRifuE5ieefo' };
const listId = 'PL_custom-123456789';
const firstId = 'dQw4w9WgXcQ';
const secondId = 'abc_DEF-123';

describe('parseIdlePlaylistUrl', () => {
    it('parses the default playlist and ignores the sharing parameter', () => {
        expect(DEFAULT_IDLE_PLAYLIST_URL).toBe(
            'https://youtube.com/playlist?list=PLRifuE5ieefo&si=swIKUIrOOYLj86b8',
        );
        expect(parseIdlePlaylistUrl(DEFAULT_IDLE_PLAYLIST_URL)).toEqual(defaultSource);
    });

    it.each([
        `  http://WWW.YOUTUBE.COM/playlist?list=${listId}  `,
        `https://m.youtube.com/watch?v=${firstId}&list=${listId}`,
        `https://youtu.be/${firstId}?list=${listId}`,
        `https://music.youtube.com/playlist?list=${listId}`,
        `https://www.youtube-nocookie.com/playlist?list=${listId}`,
        `https://youtube-nocookie.com/playlist?list=${listId}`,
    ])('parses a playlist URL %s', (url) => {
        expect(parseIdlePlaylistUrl(url)).toEqual({ type: 'playlist', listId });
    });

    it('drops invalid and repeated video IDs while preserving the original order', () => {
        const url = `https://www.youtube.com/watch_videos///?video_ids=${secondId},bad,${firstId},${secondId},${firstId}`;
        expect(parseIdlePlaylistUrl(url)).toEqual({
            type: 'videos',
            videoIds: [secondId, firstId],
        });
    });

    it('keeps only the first 50 valid unique video IDs', () => {
        const ids = Array.from({ length: 52 }, (_, i) => `video${String(i).padStart(6, '0')}`);
        const url = `https://youtube.com/watch_videos?video_ids=bad,${ids[0]},${ids.join(',')}`;
        expect(parseIdlePlaylistUrl(url)).toEqual({ type: 'videos', videoIds: ids.slice(0, 50) });
    });

    it.each([
        `https://youtube.com/watch_videos?video_ids=bad,too-short&list=${listId}`,
        `https://youtube.com/watch_videos?list=${listId}`,
        `https://youtu.be/watch_videos?video_ids=${firstId}`,
        `https://youtube.com.evil.com/playlist?list=${listId}`,
        `ftp://youtube.com/playlist?list=${listId}`,
        `https://youtube.com/watch?v=${firstId}`,
        'https://youtube.com/playlist?list=short',
        `https://youtube.com/playlist?list=${'a'.repeat(65)}`,
        'https://youtube.com/playlist?list=invalid%24list',
        'not a URL',
    ])('rejects %s', (url) => {
        expect(parseIdlePlaylistUrl(url)).toBeNull();
    });
});

describe('resolveIdlePlaylist', () => {
    it('uses the default when the runtime setting is unset', () => {
        expect(resolveIdlePlaylist(undefined)).toEqual(defaultSource);
    });

    it.each(['', '   ', 'not a URL'])('disables the feature for an explicit value of %j', (raw) => {
        expect(resolveIdlePlaylist(raw)).toBeNull();
    });

    it('accepts a custom watch_videos URL', () => {
        expect(
            resolveIdlePlaylist(`https://youtube.com/watch_videos?video_ids=${firstId},${secondId}`),
        ).toEqual({ type: 'videos', videoIds: [firstId, secondId] });
    });
});
