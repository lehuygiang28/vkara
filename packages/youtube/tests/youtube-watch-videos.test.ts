import { describe, expect, it } from 'vitest';

import { parseWatchVideosUrl } from '../src/youtube-watch-videos';

const SAMPLE = 'https://www.youtube.com/watch_videos?video_ids=dQw4w9WgXcQ,9bZkp7q19f0,kJQP7kiw5Fk';

describe('parseWatchVideosUrl', () => {
    it.each([
        ['https://[bad]/watch_videos?video_ids=dQw4w9WgXcQ', 'absent'],
        ['https://m.youtube.com/watch_videos/?feature=share', 'invalid'],
        ['https://m.youtube.com/watch_videos/?video_ids=dQw4w9WgXcQ%2C9bZkp7q19f0', 'ok'],
    ])('distinguishes malformed URLs from invalid imports: %s', (url, kind) => {
        expect(parseWatchVideosUrl(url)).toEqual(
            kind === 'ok' ? { kind, videoIds: ['dQw4w9WgXcQ', '9bZkp7q19f0'] } : { kind },
        );
    });
    it('keeps the order of a watch_videos URL', () => {
        expect(parseWatchVideosUrl(SAMPLE)).toEqual({
            kind: 'ok',
            videoIds: ['dQw4w9WgXcQ', '9bZkp7q19f0', 'kJQP7kiw5Fk'],
        });
    });

    it('accepts an uppercase scheme', () => {
        expect(
            parseWatchVideosUrl('HTTPS://www.youtube.com/watch_videos?video_ids=dQw4w9WgXcQ'),
        ).toEqual({ kind: 'ok', videoIds: ['dQw4w9WgXcQ'] });
    });

    it('accepts youtube.com without www', () => {
        expect(
            parseWatchVideosUrl('https://youtube.com/watch_videos?video_ids=dQw4w9WgXcQ'),
        ).toEqual({ kind: 'ok', videoIds: ['dQw4w9WgXcQ'] });
    });

    it('rejects a space, a short token, and an empty video_ids', () => {
        expect(
            parseWatchVideosUrl(
                'https://www.youtube.com/watch_videos?video_ids=dQw4w9WgXcQ, 9bZkp7q19f0',
            ).kind,
        ).toBe('invalid');
        expect(
            parseWatchVideosUrl('https://www.youtube.com/watch_videos?video_ids=dQw4w9WgXcQ,short')
                .kind,
        ).toBe('invalid');
        expect(parseWatchVideosUrl('https://www.youtube.com/watch_videos?video_ids=').kind).toBe(
            'invalid',
        );
    });

    it('keeps the first 50 ids', () => {
        const ids = Array.from({ length: 60 }, (_, index) =>
            index % 2 === 0 ? 'dQw4w9WgXcQ' : '9bZkp7q19f0',
        );
        const parsed = parseWatchVideosUrl(
            `https://www.youtube.com/watch_videos?video_ids=${ids.join(',')}`,
        );
        expect(parsed.kind).toBe('ok');
        if (parsed.kind === 'ok') {
            expect(parsed.videoIds).toHaveLength(50);
            expect(parsed.videoIds[0]).toBe('dQw4w9WgXcQ');
            expect(parsed.videoIds[49]).toBe('9bZkp7q19f0');
        }
    });

    it('returns absent for a normal playlist URL', () => {
        expect(
            parseWatchVideosUrl(
                'https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
            ),
        ).toEqual({ kind: 'absent' });
    });
});
