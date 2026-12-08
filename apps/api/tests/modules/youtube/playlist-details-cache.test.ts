import { describe, expect, it, vi } from 'vitest';

import {
    getCachedPlaylistDetails,
    readCachedPlaylistDetails,
    storeFullPlaylistDetailsCache,
} from '@/modules/youtube/playlist-details-cache';

const video = {
    id: 'vid1',
    title: 'Song',
    duration: 200,
    duration_formatted: '3:20',
    type: 'video',
    uploadedAt: '2020-01-01',
    url: 'https://www.youtube.com/watch?v=vid1',
    views: 100,
    channels: [{ name: 'Artist', verified: true }],
    thumbnails: [{ url: 'https://i.ytimg.com/vi/vid1/default.jpg' }],
};

const validPayload = {
    playlist: { id: 'PLabc', title: 'Karaoke', videoCount: 1 },
    videos: [video],
};

describe('getCachedPlaylistDetails', () => {
    it.each([null, { playlist: validPayload.playlist, videos: [null] }])(
        'treats the malformed cache entry %j as a miss',
        async (payload) => {
            const redis = { get: vi.fn().mockResolvedValue(JSON.stringify(payload)) } as never;
            await expect(getCachedPlaylistDetails(redis, 'k')).resolves.toBeUndefined();
        },
    );

    it('returns validated playlist details from Redis JSON', async () => {
        const redis = {
            get: vi.fn().mockResolvedValue(JSON.stringify(validPayload)),
        } as never;

        await expect(
            getCachedPlaylistDetails(redis, 'youtube-playlist-details:PLabc:all'),
        ).resolves.toEqual(validPayload);
    });

    it('rejects cache payloads with non-object playlist or non-string playlist id', async () => {
        const redis = {
            get: vi
                .fn()
                .mockResolvedValueOnce(
                    JSON.stringify({
                        playlist: 'PLabc',
                        videos: validPayload.videos,
                    }),
                )
                .mockResolvedValueOnce(
                    JSON.stringify({
                        playlist: { id: 1, title: 'Karaoke', videoCount: 1 },
                        videos: validPayload.videos,
                    }),
                ),
        } as never;

        await expect(getCachedPlaylistDetails(redis, 'k1')).resolves.toBeUndefined();
        await expect(getCachedPlaylistDetails(redis, 'k2')).resolves.toBeUndefined();
    });

    it('rejects cache payloads when any video entry is invalid', async () => {
        const redis = {
            get: vi.fn().mockResolvedValue(
                JSON.stringify({
                    playlist: validPayload.playlist,
                    videos: [{ id: 1, title: 'Song' }],
                }),
            ),
        } as never;

        await expect(getCachedPlaylistDetails(redis, 'k')).resolves.toBeUndefined();
    });

    it('preserves thumbnail dimensions and live state while discarding invalid nested entries', async () => {
        const thumbnail = {
            url: 'https://i.ytimg.com/vi/vid1/hqdefault.jpg',
            width: 480,
            height: 360,
        };
        const playlist = {
            ...validPayload.playlist,
            channelName: 'Artist',
            thumbnails: [thumbnail],
        };
        const liveVideo = { ...video, isLive: true, thumbnails: [thumbnail] };
        const redis = {
            get: vi.fn().mockResolvedValue(
                JSON.stringify({
                    playlist: { ...playlist, thumbnails: [null, thumbnail] },
                    videos: [
                        {
                            ...liveVideo,
                            channels: [
                                null,
                                { name: 'Invalid', verified: 'yes' },
                                ...liveVideo.channels,
                            ],
                            thumbnails: [{ url: '' }, thumbnail],
                        },
                    ],
                }),
            ),
        } as never;

        await expect(getCachedPlaylistDetails(redis, 'k')).resolves.toEqual({
            playlist,
            videos: [liveVideo],
        });
    });
});

describe('readCachedPlaylistDetails', () => {
    it('ignores a corrupt scoped preview and recovers from the full playlist cache', async () => {
        const get = vi
            .fn()
            .mockResolvedValueOnce(
                JSON.stringify({
                    ...validPayload,
                    videos: [{ ...video, channels: [{ name: 'Artist', verified: 'yes' }] }],
                }),
            )
            .mockResolvedValueOnce(JSON.stringify(validPayload));

        await expect(
            readCachedPlaylistDetails({ get } as never, 'PLabc', {
                fetchAll: false,
                videoLimit: 1,
            }),
        ).resolves.toEqual(validPayload);
        expect(get.mock.calls).toEqual([
            ['youtube-playlist-details:PLabc:limit:1'],
            ['youtube-playlist-details:PLabc:all'],
        ]);
    });

    it('slices a full cached playlist for limited preview scopes', async () => {
        const fullPayload = {
            playlist: { id: 'PLabc', title: 'Karaoke', videoCount: 2 },
            videos: [
                video,
                {
                    ...video,
                    id: 'vid2',
                    url: 'https://www.youtube.com/watch?v=vid2',
                },
            ],
        };
        const redis = {
            get: vi
                .fn()
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce(JSON.stringify(fullPayload)),
        } as never;

        await expect(
            readCachedPlaylistDetails(redis, 'PLabc', { fetchAll: false, videoLimit: 1 }),
        ).resolves.toEqual({
            playlist: fullPayload.playlist,
            videos: [video],
        });
    });
});

describe('storeFullPlaylistDetailsCache', () => {
    it('does not overwrite a full entry with an empty result for a nonempty playlist', async () => {
        const set = vi.fn();
        await storeFullPlaylistDetailsCache({ set } as never, { ...validPayload, videos: [] });
        expect(set).not.toHaveBeenCalled();
    });

    it('writes only the canonical full playlist cache key', async () => {
        const set = vi.fn().mockResolvedValue('OK');
        const redis = { set } as never;

        await storeFullPlaylistDetailsCache(redis, validPayload);

        expect(set).toHaveBeenCalledTimes(1);
        expect(set.mock.calls[0]?.[0]).toBe('youtube-playlist-details:PLabc:all');
    });
});
