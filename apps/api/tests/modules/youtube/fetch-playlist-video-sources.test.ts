import Redis from 'ioredis';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getCachedChannel } from '@/modules/youtube/channel-cache';
import { fetchYoutubePlaylistVideos } from '@/modules/youtube/fetch-playlist-videos';

import { memoryRedis } from '../../helpers/memory-redis';

const { getPlaylist, getVideo, postInnertube, youtubeOutboundFetch } = vi.hoisted(() => ({
    getPlaylist: vi.fn(),
    getVideo: vi.fn(),
    postInnertube: vi.fn(),
    youtubeOutboundFetch: vi.fn(),
}));

vi.mock('@/env', () => ({ env: { NODE_ENV: 'test', YOUTUBE_EMBED_PREFILTER_LIST: false } }));
vi.mock('@/modules/youtube/youtubei-client', () => ({
    getYoutubeiClient: () => ({ getPlaylist, getVideo }),
}));
vi.mock('@/modules/youtube/innertube-post', () => ({ postInnertube }));
vi.mock('@/modules/youtube/youtube-outbound-fetch', () => ({ youtubeOutboundFetch }));

const PLAYLIST_ID = 'PLRH1bes7ddmWZCJsf02s3WLhtMV2dXbWO';
const SEED_ID = 'F8kxL8y5hHw';
const MIX_ID = `RDMM${SEED_ID}`;
const FIRST_ID = 'HX3UcwUYMjM';
const SECOND_ID = 'kXUjz4xQKRo';
const THIRD_ID = 'dQw4w9WgXcQ';
const CHANNEL = { id: 'UCkaraoke', name: 'Karaoke Studio' };

function mixPayload(...contents: unknown[]) {
    return { contents: { twoColumnWatchNextResults: { playlist: { playlist: { contents } } } } };
}

function panel(videoId: string, details: object = {}) {
    return { playlistPanelVideoRenderer: { videoId, ...details } };
}

function browsePage(ids: string[], continuation?: string) {
    const continuationItems: object[] = ids.map((contentId) => ({
        lockupViewModel: {
            contentId,
            contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
            metadata: {
                lockupMetadataViewModel: {
                    title: { content: `Song ${contentId}` },
                    image: {},
                    metadata: {
                        contentMetadataViewModel: {
                            metadataRows: [
                                { metadataParts: [{ text: { content: 'Browse Artist' } }] },
                                {
                                    metadataParts: [
                                        { text: { content: '300 views' } },
                                        { text: { content: '1 year ago' } },
                                    ],
                                },
                            ],
                        },
                    },
                },
            },
            contentImage: {
                thumbnailViewModel: {
                    image: {
                        sources: [
                            {
                                url: `https://i.ytimg.com/vi/${contentId}/hqdefault.jpg`,
                                width: 480,
                                height: 360,
                            },
                        ],
                    },
                    overlays: [
                        {
                            thumbnailBottomOverlayViewModel: {
                                badges: [{ thumbnailBadgeViewModel: { text: '3:21' } }],
                            },
                        },
                    ],
                },
            },
        },
    }));
    if (continuation) {
        continuationItems.push({
            continuationItemRenderer: {
                continuationEndpoint: { continuationCommand: { token: continuation } },
            },
        });
    }
    return {
        onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems } }],
    };
}

function compact(id: string) {
    return { id, title: `Song ${id}`, duration: 90, channel: CHANNEL };
}

beforeEach(() => {
    vi.resetAllMocks();
    getPlaylist.mockRejectedValue(new Error('No SDK playlist'));
    postInnertube.mockRejectedValue(new Error('No InnerTube response'));
    youtubeOutboundFetch.mockResolvedValue(new Response(null, { status: 503 }));
    getVideo.mockRejectedValue(new Error('No seed video'));
});

describe('standard playlist sources', () => {
    it('defaults to full SDK pagination and caps the returned rows', async () => {
        const items = [compact(FIRST_ID)];
        const next = vi.fn<(pages: number) => Promise<void>>(async () => {
            items.push(compact(SECOND_ID), compact(THIRD_ID));
        });
        getPlaylist.mockResolvedValue({ videos: { items, continuation: 'page-2', next } });

        const videos = await fetchYoutubePlaylistVideos(PLAYLIST_ID, { limit: 2 });

        expect(videos.map(({ id }) => id)).toEqual([FIRST_ID, SECOND_ID]);
        expect(next.mock.calls).toEqual([[0]]);
        expect(postInnertube).not.toHaveBeenCalled();
    });

    it('falls back after an SDK error and stops browse pagination at the limit', async () => {
        postInnertube
            .mockResolvedValueOnce({ data: browsePage([FIRST_ID], 'page-2') })
            .mockResolvedValueOnce({ data: browsePage([SECOND_ID, THIRD_ID], 'page-3') });

        const videos = await fetchYoutubePlaylistVideos(PLAYLIST_ID, { limit: 2 });

        expect(videos.map(({ id, title }) => ({ id, title }))).toEqual([
            { id: FIRST_ID, title: `Song ${FIRST_ID}` },
            { id: SECOND_ID, title: `Song ${SECOND_ID}` },
        ]);
        expect(postInnertube.mock.calls.map(([, path, input]) => [path, input])).toEqual([
            ['/youtubei/v1/browse', { browseId: `VL${PLAYLIST_ID}` }],
            ['/youtubei/v1/browse', { continuation: 'page-2' }],
        ]);
    });

    it.each(['rejected', 'empty'])(
        'keeps browse results when the next page is %s',
        async (outcome) => {
            postInnertube.mockResolvedValueOnce({ data: browsePage([FIRST_ID], 'page-2') });
            if (outcome === 'rejected') {
                postInnertube.mockRejectedValueOnce(new Error('Continuation unavailable'));
            } else {
                postInnertube.mockResolvedValueOnce({ data: browsePage([], 'page-3') });
            }

            const videos = await fetchYoutubePlaylistVideos(PLAYLIST_ID, { limit: 3 });

            expect(videos.map(({ id }) => id)).toEqual([FIRST_ID]);
            expect(postInnertube).toHaveBeenCalledTimes(2);
        },
    );

    it('returns no rows when neither SDK nor browse is available', async () => {
        await expect(fetchYoutubePlaylistVideos(PLAYLIST_ID)).resolves.toEqual([]);
    });
});

describe('Mix playlist sources', () => {
    it('normalizes sparse raw Mix rows without dropping subsequent songs', async () => {
        postInnertube.mockResolvedValue({
            data: mixPayload(
                { continuationItemRenderer: {} },
                panel(FIRST_ID, {
                    title: { runs: [{ text: 'Song' }, {}] },
                    shortBylineText: { runs: [{}, { text: 'Artist' }] },
                    lengthText: { simpleText: '45' },
                }),
                panel(SECOND_ID, { lengthText: { simpleText: '' } }),
                panel(THIRD_ID),
            ),
        });

        await expect(fetchYoutubePlaylistVideos(MIX_ID)).resolves.toEqual([
            expect.objectContaining({
                id: FIRST_ID,
                title: 'Song',
                duration: 45,
                duration_formatted: '00:45',
                channels: [{ name: 'Artist', verified: false }],
            }),
            expect.objectContaining({ id: SECOND_ID, duration: 0 }),
            expect.objectContaining({ id: THIRD_ID, duration: 0, duration_formatted: '0:00' }),
        ]);
        expect(youtubeOutboundFetch).not.toHaveBeenCalled();
    });

    it('returns the selected seed placeholder when HTML has no Mix panels and the seed is missing', async () => {
        postInnertube.mockResolvedValue({ data: {} });
        youtubeOutboundFetch.mockResolvedValue(
            new Response(`<script>var ytInitialData = ${JSON.stringify(mixPayload())};</script>`),
        );
        getVideo.mockResolvedValue(null);

        await expect(fetchYoutubePlaylistVideos(MIX_ID)).resolves.toEqual([
            expect.objectContaining({ id: SEED_ID, title: 'Untitled', duration: 0 }),
        ]);
        expect(getVideo).toHaveBeenCalledExactlyOnceWith(SEED_ID);
    });

    it('uses SDK results without trying raw next, HTML, or the seed', async () => {
        getPlaylist.mockResolvedValue({ videos: [compact(FIRST_ID), compact(SECOND_ID)] });

        await expect(fetchYoutubePlaylistVideos(MIX_ID, { limit: 1 })).resolves.toEqual([
            expect.objectContaining({ id: FIRST_ID, duration: 90 }),
        ]);
        expect(getPlaylist).toHaveBeenCalledWith(MIX_ID);
        expect(postInnertube).not.toHaveBeenCalled();
        expect(youtubeOutboundFetch).not.toHaveBeenCalled();
        expect(getVideo).not.toHaveBeenCalled();
    });

    it('maps raw next panels in order, skipping unavailable rows before applying the limit', async () => {
        getPlaylist.mockResolvedValue({ videos: [] });
        postInnertube.mockResolvedValue({
            data: mixPayload(
                { playlistPanelVideoRenderer: { title: { simpleText: 'Unavailable' } } },
                panel(FIRST_ID, {
                    title: { runs: [{ text: 'Live ' }, { text: 'Session' }] },
                    lengthText: { simpleText: '1:02:03' },
                    shortBylineText: { runs: [{ text: ' Karaoke ' }, { text: 'Studio ' }] },
                    thumbnail: {
                        thumbnails: [
                            {
                                url: `https://i.ytimg.com/vi/${FIRST_ID}/hqdefault.jpg`,
                                width: 480,
                                height: 360,
                            },
                        ],
                    },
                }),
                panel(SECOND_ID, { lengthText: { simpleText: 'LIVE' } }),
                panel(THIRD_ID),
            ),
        });

        await expect(fetchYoutubePlaylistVideos(MIX_ID, { limit: 2 })).resolves.toEqual([
            expect.objectContaining({
                id: FIRST_ID,
                title: 'Live Session',
                duration: 3723,
                channels: [{ name: 'Karaoke Studio', verified: false }],
                thumbnails: expect.arrayContaining([
                    {
                        url: `https://i.ytimg.com/vi/${FIRST_ID}/hqdefault.jpg`,
                        width: 480,
                        height: 360,
                    },
                ]),
            }),
            expect.objectContaining({
                id: SECOND_ID,
                title: 'Untitled',
                duration: 0,
                duration_formatted: 'LIVE',
                channels: [{ name: 'Unknown', verified: false }],
            }),
        ]);
        expect(postInnertube).toHaveBeenCalledExactlyOnceWith(
            expect.anything(),
            '/youtubei/v1/next',
            { playlistId: MIX_ID },
        );
        expect(youtubeOutboundFetch).not.toHaveBeenCalled();
        expect(getVideo).not.toHaveBeenCalled();
    });

    it('uses English watch HTML when InnerTube returns an error payload', async () => {
        postInnertube.mockResolvedValue({ data: { error: { code: 403 } } });
        const data = mixPayload(
            panel(FIRST_ID, {
                title: { simpleText: 'Watch-page song' },
                lengthText: { simpleText: '2:05' },
            }),
        );
        youtubeOutboundFetch.mockResolvedValue(
            new Response(`<script>var ytInitialData = ${JSON.stringify(data)};</script>`),
        );

        await expect(fetchYoutubePlaylistVideos(MIX_ID)).resolves.toEqual([
            expect.objectContaining({ id: FIRST_ID, title: 'Watch-page song', duration: 125 }),
        ]);
        expect(youtubeOutboundFetch).toHaveBeenCalledExactlyOnceWith(
            `https://www.youtube.com/watch?v=${SEED_ID}&list=${MIX_ID}&hl=en`,
            expect.objectContaining({
                headers: expect.objectContaining({ 'accept-language': 'en-US,en;q=0.9' }),
            }),
        );
        expect(getVideo).not.toHaveBeenCalled();
    });

    it('loads the explicitly selected seed when raw next is empty and HTML is malformed', async () => {
        postInnertube.mockResolvedValue({ data: mixPayload() });
        youtubeOutboundFetch.mockResolvedValue(
            new Response('<script>var ytInitialData = {broken};</script>'),
        );
        getVideo.mockResolvedValue({
            ...compact(SECOND_ID),
            uploadDate: '2024-01-02',
            viewCount: 87,
        });

        await expect(
            fetchYoutubePlaylistVideos(
                `https://www.youtube.com/watch?v=${SECOND_ID}&list=${MIX_ID}`,
            ),
        ).resolves.toEqual([
            expect.objectContaining({
                id: SECOND_ID,
                duration: 90,
                uploadedAt: '2024-01-02',
                views: 87,
            }),
        ]);
        expect(getVideo).toHaveBeenCalledExactlyOnceWith(SECOND_ID);
    });

    it.each(['non-OK', 'rejected'])(
        'returns a seed placeholder when all sources fail (HTML %s)',
        async (outcome) => {
            if (outcome === 'rejected') {
                youtubeOutboundFetch.mockRejectedValue(new Error('Watch page unavailable'));
            }

            await expect(fetchYoutubePlaylistVideos(MIX_ID)).resolves.toEqual([
                expect.objectContaining({
                    id: SEED_ID,
                    title: 'Untitled',
                    duration: 0,
                    duration_formatted: '0:00',
                    url: `https://www.youtube.com/watch?v=${SEED_ID}`,
                    thumbnails: expect.arrayContaining([
                        expect.objectContaining({ url: expect.stringContaining(SEED_ID) }),
                    ]),
                }),
            ]);
            expect(getVideo).toHaveBeenCalledExactlyOnceWith(SEED_ID);
        },
    );

    it('returns no rows when a seedless Mix has no usable watch-page payload', async () => {
        youtubeOutboundFetch.mockResolvedValue(new Response('<html>No initial data</html>'));

        await expect(
            fetchYoutubePlaylistVideos('https://www.youtube.com/watch?list=RD'),
        ).resolves.toEqual([]);
        expect(getVideo).not.toHaveBeenCalled();
    });
});

describe('Redis-backed playlist preparation', () => {
    let redisClient: Redis;

    beforeEach(() => {
        const memory = memoryRedis();
        redisClient = new Redis({ lazyConnect: true });
        vi.spyOn(redisClient, 'get').mockImplementation((key) => memory.get(String(key)));
        vi.spyOn(redisClient, 'set').mockImplementation((key, value, ...args) =>
            memory.set(String(key), String(value), ...args),
        );
    });

    afterEach(() => {
        redisClient.disconnect();
    });

    it('keeps sparse Mix rows with missing or blank duration during enrichment', async () => {
        postInnertube.mockResolvedValueOnce({ data: {} });
        const data = mixPayload(
            panel(FIRST_ID),
            panel(SECOND_ID, { lengthText: { simpleText: '' } }),
        );
        youtubeOutboundFetch.mockResolvedValue(
            new Response(`<script>var ytInitialData = ${JSON.stringify(data)};</script>`),
        );

        await expect(fetchYoutubePlaylistVideos(MIX_ID, { redisClient })).resolves.toEqual([
            expect.objectContaining({ id: FIRST_ID, duration: 0 }),
            expect.objectContaining({ id: SECOND_ID, duration: 0 }),
        ]);
        expect(youtubeOutboundFetch).toHaveBeenCalledTimes(1);
    });

    it('reuses prefetched browse pages when the SDK fails, retaining metadata from both pages', async () => {
        postInnertube
            .mockResolvedValueOnce({ data: browsePage([FIRST_ID], 'page-2') })
            .mockResolvedValueOnce({ data: browsePage([SECOND_ID]) });

        await expect(
            fetchYoutubePlaylistVideos(PLAYLIST_ID, { limit: 2, redisClient }),
        ).resolves.toEqual([
            expect.objectContaining({
                id: FIRST_ID,
                views: 300,
                channels: [{ name: 'Browse Artist', verified: false }],
            }),
            expect.objectContaining({
                id: SECOND_ID,
                views: 300,
                channels: [{ name: 'Browse Artist', verified: false }],
            }),
        ]);
        expect(postInnertube.mock.calls.map(([, , input]) => input)).toEqual([
            { browseId: `VL${PLAYLIST_ID}` },
            { continuation: 'page-2' },
        ]);
        expect(getVideo).not.toHaveBeenCalled();
    });

    it('enriches raw Mix rows, then reuses channel verification on a later playlist fetch', async () => {
        const raw = mixPayload(
            {},
            panel(FIRST_ID, {
                title: { simpleText: 'Raw song' },
                lengthText: { simpleText: '3:21' },
                shortViewsText: { simpleText: '2.5K views' },
                ownerBadges: [
                    { metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_VERIFIED_ARTIST' } },
                ],
            }),
            panel(SECOND_ID),
        );
        postInnertube.mockResolvedValueOnce({ data: raw });
        getVideo.mockResolvedValue({ channels: [CHANNEL] });

        await expect(
            fetchYoutubePlaylistVideos(MIX_ID, { limit: 1, redisClient }),
        ).resolves.toEqual([
            expect.objectContaining({
                id: FIRST_ID,
                title: 'Raw song',
                duration: 201,
                views: 2500,
                channels: [{ name: CHANNEL.name, verified: true }],
            }),
        ]);
        await expect(getCachedChannel(redisClient, CHANNEL.id)).resolves.toEqual({
            ...CHANNEL,
            verified: true,
        });

        getPlaylist.mockResolvedValue({ videos: [compact(SECOND_ID)] });
        await expect(fetchYoutubePlaylistVideos(MIX_ID, { redisClient })).resolves.toEqual([
            expect.objectContaining({
                id: SECOND_ID,
                channels: [{ name: CHANNEL.name, verified: true }],
            }),
        ]);
        expect(postInnertube).toHaveBeenCalledTimes(1);
        expect(getVideo).toHaveBeenCalledTimes(1);
        expect(youtubeOutboundFetch).not.toHaveBeenCalled();
    });

    it('prepares watch-page rows with their metadata after raw next yields no valid videos', async () => {
        postInnertube.mockResolvedValueOnce({
            data: mixPayload({ playlistPanelVideoRenderer: {} }),
        });
        const data = mixPayload(
            panel(FIRST_ID, {
                title: { simpleText: 'Watch-page song' },
                lengthText: { simpleText: '123' },
                viewCountText: { simpleText: '234 views' },
                ownerBadges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_VERIFIED' } }],
            }),
        );
        youtubeOutboundFetch.mockResolvedValue(
            new Response(`<script>var ytInitialData = ${JSON.stringify(data)};</script>`),
        );
        getVideo.mockResolvedValue({ channels: [CHANNEL] });

        await expect(fetchYoutubePlaylistVideos(MIX_ID, { redisClient })).resolves.toEqual([
            expect.objectContaining({
                id: FIRST_ID,
                duration: 123,
                views: 234,
                channels: [{ name: CHANNEL.name, verified: true }],
            }),
        ]);
        expect(postInnertube).toHaveBeenCalledTimes(1);
    });
});
