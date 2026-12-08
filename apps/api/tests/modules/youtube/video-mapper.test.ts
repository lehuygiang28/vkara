import { describe, expect, it } from 'vitest';
import { BaseChannel, Client, LiveVideo, Thumbnails, Video, VideoCompact } from 'youtubei';

import {
    mapYoutubeiFullVideo,
    mapYoutubeiThumbnails,
    mapYoutubeiVideo,
} from '@/modules/youtube/video-mapper';

const client = new Client();
const channel = new BaseChannel({ client, name: 'Night Duets' });
const id = 'kXUjz4xQKRo';

describe('mapYoutubeiThumbnails', () => {
    it('enriches sparse youtubei hqdefault data with canonical sizes', () => {
        const supplied = new Thumbnails();
        supplied.push(
            { url: '', width: 0, height: 0 },
            {
                url: 'https://i.ytimg.com/vi/abc123/hqdefault.jpg?signed=1',
                width: 336,
                height: 188,
            },
        );
        const thumbnails = mapYoutubeiThumbnails('abc123', supplied);

        expect(thumbnails[0]?.url).toContain('/default.jpg');
        expect(thumbnails.at(-1)?.url).toContain('/maxresdefault.jpg');
        expect(thumbnails.some((entry) => entry.url.includes('hqdefault'))).toBe(true);
        expect(thumbnails.every((entry) => entry.url)).toBe(true);
    });

    it('falls back to standard YouTube thumbnail sizes when youtubei returns nothing', () => {
        const thumbnails = mapYoutubeiThumbnails('abc123');

        expect(thumbnails[0]?.url).toContain('/default.jpg');
        expect(thumbnails.at(-1)?.url).toContain('/maxresdefault.jpg');
        expect(thumbnails.length).toBeGreaterThan(1);
    });
});

describe('queue video mapping', () => {
    it('maps a full VOD with its duration, upload date, views, and uploader', () => {
        const video = new Video({
            client,
            id,
            title: 'Night Duets (Karaoke)',
            duration: 3661,
            uploadDate: '2026-01-05',
            viewCount: 2345,
            channel,
            isLiveContent: false,
        });
        expect(mapYoutubeiFullVideo(video)).toMatchObject({
            id,
            title: 'Night Duets (Karaoke)',
            duration: 3661,
            duration_formatted: '01:01:01',
            url: `https://www.youtube.com/watch?v=${id}`,
            type: 'video',
            uploadedAt: '2026-01-05',
            views: 2345,
            channels: [{ name: 'Night Duets', verified: false }],
            isLive: false,
        });
    });

    it('maps a full live result without VOD metadata and a dated VOD without a duration', () => {
        const live = new LiveVideo({ client, id, title: 'Karaoke live', isLiveContent: true });
        expect(mapYoutubeiFullVideo(live)).toMatchObject({
            duration: 0,
            duration_formatted: '',
            uploadedAt: '',
            views: 0,
            channels: [{ name: 'N/A', verified: false }],
            isLive: true,
        });
        const dated = new Video({
            client,
            id,
            title: 'Archived karaoke',
            uploadDate: '2026-01-05',
            duration: undefined,
        });
        expect(mapYoutubeiFullVideo(dated)).toMatchObject({
            duration: 0,
            duration_formatted: '00:00',
            uploadedAt: '2026-01-05',
            isLive: false,
        });
    });

    it('keeps explicit compact metadata overrides, including a zero view count', () => {
        const video = new VideoCompact({
            client,
            id,
            title: 'Duet',
            duration: 201,
            viewCount: 25,
            channel,
        });
        const channels = [{ name: 'Guest Artist', verified: true }];
        expect(mapYoutubeiVideo(video, { channels, views: 0 })).toMatchObject({
            duration: 201,
            duration_formatted: '03:21',
            uploadedAt: '',
            views: 0,
            channels,
            isLive: false,
        });
        expect(mapYoutubeiVideo(video, { channels: [] })).toMatchObject({
            views: 25,
            channels: [{ name: 'Night Duets', verified: false }],
        });
    });

    it('distinguishes sparse live cards from dated cards that lack a duration', () => {
        const fields = {
            client,
            id,
            title: 'Karaoke',
            duration: null,
            viewCount: null,
            isLive: false,
        };
        const live = new VideoCompact(fields);
        expect(mapYoutubeiVideo(live)).toMatchObject({
            isLive: true,
            duration: 0,
            duration_formatted: '',
            views: 0,
            channels: [{ name: 'N/A', verified: false }],
        });
        const dated = new VideoCompact({ ...fields, uploadDate: '2026-01-05' });
        expect(mapYoutubeiVideo(dated)).toMatchObject({
            isLive: false,
            duration: 0,
            duration_formatted: '00:00',
            uploadedAt: '2026-01-05',
        });
    });
});
