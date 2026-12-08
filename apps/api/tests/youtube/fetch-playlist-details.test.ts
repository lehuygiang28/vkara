import { describe, expect, it, vi, beforeEach } from 'vitest';

const { fetchYoutubePlaylistVideos, getPlaylist } = vi.hoisted(() => ({
    fetchYoutubePlaylistVideos: vi.fn(),
    getPlaylist: vi.fn(),
}));

vi.mock('@/modules/youtube/fetch-playlist-videos', () => ({
    fetchYoutubePlaylistVideos,
}));

vi.mock('@/modules/youtube/youtubei-client', () => ({
    getYoutubeiClient: () => ({
        getPlaylist,
    }),
}));

import { fetchYoutubePlaylistDetails } from '@/modules/youtube/fetch-playlist-details';

describe('fetchYoutubePlaylistDetails', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('returns playlist metadata and videos for standard playlists', async () => {
        fetchYoutubePlaylistVideos.mockResolvedValue([
            {
                id: 'vid1',
                title: 'Song A',
                duration: 200,
                duration_formatted: '3:20',
                type: 'video',
                url: 'https://www.youtube.com/watch?v=vid1',
                uploadedAt: '',
                views: 0,
                channels: [{ name: 'Channel', verified: false }],
                thumbnails: [{ url: 'https://example.com/vid1.jpg', width: 120, height: 90 }],
            },
        ]);

        getPlaylist.mockResolvedValue({
            id: 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
            title: 'Karaoke Hits',
            videoCount: 42,
            thumbnails: [{ url: 'https://example.com/pl.jpg', width: 320, height: 180 }],
            channel: { name: 'VKara' },
            videos: { items: [] },
        });

        const redisClient = {} as never;
        const result = await fetchYoutubePlaylistDetails('PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI', {
            videoLimit: 25,
            redisClient,
        });

        expect(fetchYoutubePlaylistVideos).toHaveBeenCalledWith(
            'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
            expect.objectContaining({ limit: 25, fetchAll: false, redisClient }),
        );
        expect(result.playlist.title).toBe('Karaoke Hits');
        expect(result.playlist.videoCount).toBe(42);
        expect(result.videos).toHaveLength(1);
    });

    it('falls back when standard metadata fetch fails', async () => {
        fetchYoutubePlaylistVideos.mockResolvedValue([]);
        getPlaylist.mockRejectedValue(new Error('network'));

        const result = await fetchYoutubePlaylistDetails('PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI', {
            videoLimit: 10,
        });

        expect(result.playlist.id).toBe('PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI');
        expect(result.videos).toEqual([]);
    });

    it('builds mix metadata from returned videos', async () => {
        fetchYoutubePlaylistVideos.mockResolvedValue([
            {
                id: 'vid9',
                title: 'Seed Song',
                duration: 100,
                duration_formatted: '1:40',
                type: 'video',
                url: 'https://www.youtube.com/watch?v=vid9',
                uploadedAt: '',
                views: 0,
                channels: [{ name: 'Artist', verified: false }],
                thumbnails: [{ url: 'https://example.com/seed.jpg', width: 120, height: 90 }],
            },
        ]);

        const result = await fetchYoutubePlaylistDetails('RDMMF8kxL8y5hHw', { videoLimit: 5 });

        expect(getPlaylist).not.toHaveBeenCalled();
        expect(result.playlist.title).toContain('Seed Song');
        expect(result.playlist.videoCount).toBe(1);
    });

    it('describes an empty Mix without pretending it has a cover image or owner', async () => {
        fetchYoutubePlaylistVideos.mockResolvedValue([]);

        await expect(fetchYoutubePlaylistDetails('RDMMF8kxL8y5hHw')).resolves.toEqual({
            playlist: {
                id: 'RDMMF8kxL8y5hHw',
                title: 'YouTube Mix',
                videoCount: 0,
                thumbnails: [],
            },
            videos: [],
        });
        expect(getPlaylist).not.toHaveBeenCalled();
    });

    it('uses the SDK item count and retains a best-only cover when summary metadata is missing', async () => {
        const id = 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI';
        const best = 'https://example.com/playlist-cover.jpg';
        fetchYoutubePlaylistVideos.mockResolvedValue([]);
        getPlaylist.mockResolvedValue({
            id,
            title: '',
            thumbnails: { length: 0, best },
            videos: { items: [{}, {}] },
        });

        const { playlist } = await fetchYoutubePlaylistDetails(id);
        expect(playlist).toMatchObject({ id, title: 'Untitled playlist', videoCount: 2 });
        expect(playlist.thumbnails).toContainEqual(expect.objectContaining({ url: best }));
    });

    it('rejects metadata without an identity and keeps the videos already fetched', async () => {
        const id = 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI';
        const videos = [{ id: 'vid1' }];
        fetchYoutubePlaylistVideos.mockResolvedValue(videos);
        getPlaylist.mockResolvedValue({ title: 'Wrong playlist' });

        await expect(fetchYoutubePlaylistDetails(id)).resolves.toEqual({
            playlist: { id, title: 'Untitled playlist', videoCount: 1, thumbnails: [] },
            videos,
        });
    });

    it('does not invent a thumbnail for standard playlists without a provider cover', async () => {
        const id = 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI';
        fetchYoutubePlaylistVideos.mockResolvedValue([]);
        getPlaylist.mockResolvedValue({ id, title: 'Karaoke', videoCount: 0, thumbnails: [] });

        await expect(fetchYoutubePlaylistDetails(id)).resolves.toMatchObject({
            playlist: { id, title: 'Karaoke', videoCount: 0, thumbnails: [] },
        });
    });
});
