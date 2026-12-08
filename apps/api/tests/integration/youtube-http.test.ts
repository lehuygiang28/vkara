import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { relatedInstances, searchInstances } from '@/modules/youtube/cache';
import { searchYoutubeiElysia } from '@/youtubei';

import {
    FIRST_VIDEO,
    initialSearch,
    PLAYLIST_ID,
    playlistBrowse,
    playlistContinuation,
    QUERY,
    relatedPage,
    searchContinuation,
    searchPageWithDuplicates,
    SECOND_VIDEO,
    THIRD_VIDEO,
} from '../fixtures/youtube-http';
import { memoryRedis } from '../helpers/memory-redis';

let redis: ReturnType<typeof memoryRedis>;

vi.mock('@/env', () => ({
    env: { NODE_ENV: 'test', REDIS_HOST: 'localhost', REDIS_PORT: 6379 },
}));

vi.mock('bullmq', () => ({ Queue: EventEmitter, Worker: EventEmitter }));

vi.mock('ioredis', () => ({
    default: class extends EventEmitter {
        get = (key: string) => redis.get(key);
        set = (key: string, value: string, ...args: unknown[]) => redis.set(key, value, ...args);
        del = (key: string) => redis.del(key);
        mget = (...keys: string[]) => Promise.all(keys.map(this.get));

        pipeline() {
            const writes: Promise<string | null>[] = [];
            return {
                setex: (key: string, ttl: number, value: string) => {
                    writes.push(this.set(key, value, 'EX', ttl));
                },
                exec: () => Promise.all(writes),
            };
        }
    },
}));

function post(path: string, body: object) {
    return searchYoutubeiElysia.handle(
        new Request(`http://localhost${path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
        }),
    );
}

async function expectJson(response: Response, status: number, body: unknown) {
    expect(response.status).toBe(status);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual(body);
}

function mappedVideo(id: string, title: string) {
    return expect.objectContaining({
        id,
        title,
        type: 'video',
        url: `https://www.youtube.com/watch?v=${id}`,
        duration: 201,
        duration_formatted: '03:21',
        views: 1200,
        isLive: false,
        channels: [{ name: 'Night Drive Karaoke', verified: true }],
        thumbnails: expect.arrayContaining([
            expect.objectContaining({ url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` }),
        ]),
    });
}

const upstream = new Map<string, () => Response>();
const unexpectedRequests: string[] = [];

function fixture(path: string, input: string, body: unknown, status = 200) {
    upstream.set(`${path} ${input}`, () => Response.json(body, { status }));
}

const suggestionsPath = 'suggestqueries-clients6.youtube.com/complete/search';

beforeEach(() => {
    redis = memoryRedis();
    upstream.clear();
    unexpectedRequests.length = 0;
    searchInstances.clear();
    relatedInstances.clear();

    // Fail even when the route catches an unexpected fixture miss and returns a fallback.
    vi.stubGlobal('fetch', async (input: string | Request | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        let key: string;
        if (
            url.origin === 'https://www.youtube.com' &&
            url.pathname.startsWith('/youtubei/v1/') &&
            request.method === 'POST'
        ) {
            const data: Record<string, unknown> = await request.json();
            key = `${url.pathname} ${data.continuation ?? data.query ?? data.browseId ?? data.videoId}`;
        } else {
            key = `${url.host}${url.pathname} ${url.searchParams.get('q') ?? url.searchParams.get('video_ids') ?? ''}`;
        }
        const reply = upstream.get(key);
        if (reply) return reply();

        unexpectedRequests.push(key);
        throw new Error(`No upstream fixture for ${key}`);
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
    expect(unexpectedRequests).toEqual([]);
});

describe('YouTube HTTP routes', () => {
    it('returns each video once in provider order when a search page repeats a video', async () => {
        fixture('/youtubei/v1/search', QUERY, searchPageWithDuplicates());
        await expectJson(await post('/search', { query: QUERY }), 200, {
            items: [
                mappedVideo(FIRST_VIDEO, 'Night Drive'),
                mappedVideo(SECOND_VIDEO, 'After Hours'),
            ],
        });
    });

    it.each([
        ['/search', { query: QUERY, continuation: 2 }],
        ['/suggestions', { query: 123 }],
        ['/related', { videoId: FIRST_VIDEO, continuation: {} }],
        ['/playlist', { playlistUrlOrId: PLAYLIST_ID, videoLimit: '2' }],
        ['/check-embeddable', { videoIds: [FIRST_VIDEO, 123] }],
    ])('rejects invalid %s bodies before going upstream', async (path, body) => {
        const response = await post(path, body);
        expect(response.status).toBe(422);
        expect(await response.json()).toMatchObject({ type: 'validation', on: 'body' });
    });

    it('serves only the requested search page and rotates its continuation', async () => {
        fixture('/youtubei/v1/search', QUERY, initialSearch);
        fixture(
            '/youtubei/v1/search',
            'search-page-2',
            searchContinuation(SECOND_VIDEO, 'After Hours', 'search-page-3'),
        );
        fixture(
            '/youtubei/v1/search',
            'search-page-3',
            searchContinuation(THIRD_VIDEO, 'City Lights'),
        );

        await expectJson(await post('/search', { query: QUERY }), 200, {
            items: [mappedVideo(FIRST_VIDEO, 'Night Drive')],
            continuation: 'search-page-2',
        });
        await expectJson(
            await post('/search', { query: QUERY, continuation: 'search-page-2' }),
            200,
            {
                items: [mappedVideo(SECOND_VIDEO, 'After Hours')],
                continuation: 'search-page-3',
            },
        );
        await expectJson(
            await post('/search', { query: QUERY, continuation: 'search-page-3' }),
            200,
            {
                items: [mappedVideo(THIRD_VIDEO, 'City Lights')],
            },
        );
    });

    it('can resume search from a token without an in-memory search', async () => {
        fixture(
            '/youtubei/v1/search',
            'resume-token',
            searchContinuation(SECOND_VIDEO, 'After Hours'),
        );

        await expectJson(
            await post('/search', { query: QUERY, continuation: 'resume-token' }),
            200,
            {
                items: [mappedVideo(SECOND_VIDEO, 'After Hours')],
            },
        );
    });

    it.each([
        ['zero results', { estimatedResults: '0' }],
        ['an unrecognized result layout', { estimatedResults: '23', contents: {} }],
    ])('returns an empty initial page for %s', async (_name, payload) => {
        fixture('/youtubei/v1/search', QUERY, payload);

        await expectJson(await post('/search', { query: QUERY }), 200, { items: [] });
    });

    it('ends pagination when YouTube returns an expired-token error', async () => {
        fixture('/youtubei/v1/search', QUERY, initialSearch);
        fixture(
            '/youtubei/v1/search',
            'search-page-2',
            {
                error: { code: 400, message: 'Invalid continuation', status: 'INVALID_ARGUMENT' },
            },
            400,
        );

        expect((await post('/search', { query: QUERY })).status).toBe(200);
        await expectJson(
            await post('/search', { query: QUERY, continuation: 'search-page-2' }),
            200,
            {
                items: [],
                continuation: null,
            },
        );
    });

    it('extracts ordered suggestion strings from the upstream callback', async () => {
        upstream.set(
            `${suggestionsPath} ${QUERY}`,
            () =>
                new Response(
                    `window.google.ac.h(${JSON.stringify([
                        QUERY,
                        [
                            ['night drive karaoke duet', 0],
                            ['night drive karaoke instrumental', 0],
                        ],
                    ])})`,
                ),
        );

        await expectJson(await post('/suggestions', { query: QUERY }), 200, [
            'night drive karaoke duet',
            'night drive karaoke instrumental',
        ]);
    });

    it('paginates the related shelf even when the source video cannot play', async () => {
        fixture('/youtubei/v1/player', FIRST_VIDEO, { playabilityStatus: { status: 'ERROR' } });
        fixture(
            '/youtubei/v1/next',
            FIRST_VIDEO,
            relatedPage(SECOND_VIDEO, 'After Hours', 'related-page-2'),
        );
        fixture('/youtubei/v1/next', 'related-page-2', relatedPage(THIRD_VIDEO, 'City Lights'));

        await expectJson(await post('/related', { videoId: FIRST_VIDEO }), 200, {
            items: [mappedVideo(SECOND_VIDEO, 'After Hours')],
            continuation: 'related-page-2',
        });
        await expectJson(
            await post('/related', { videoId: FIRST_VIDEO, continuation: 'related-page-2' }),
            200,
            {
                items: [mappedVideo(THIRD_VIDEO, 'City Lights')],
            },
        );
    });

    it.each(['/search', '/suggestions', '/related'])(
        'returns a stable 502 for %s upstream failure',
        async (path) => {
            const unavailable = () =>
                new Response('<html>Upstream unavailable</html>', { status: 503 });
            upstream.set(`/youtubei/v1/search ${QUERY}`, unavailable);
            upstream.set(`${suggestionsPath} ${QUERY}`, unavailable);
            upstream.set(`clients1.google.com/complete/search ${QUERY}`, unavailable);
            upstream.set(`/youtubei/v1/next ${FIRST_VIDEO}`, unavailable);
            fixture('/youtubei/v1/player', FIRST_VIDEO, { playabilityStatus: { status: 'OK' } });

            await expectJson(await post(path, { query: QUERY, videoId: FIRST_VIDEO }), 502, {
                error: 'youtube_upstream_failed',
            });
        },
    );

    it('resolves a shared playlist URL, limits the videos, and serves the normalized ID from cache', async () => {
        upstream.set(
            `www.youtube.com/watch_videos ${FIRST_VIDEO},${SECOND_VIDEO}`,
            () =>
                new Response(null, {
                    status: 302,
                    headers: { location: `/playlist?list=${PLAYLIST_ID}` },
                }),
        );
        fixture('/youtubei/v1/browse', `VL${PLAYLIST_ID}`, playlistBrowse());
        fixture('/youtubei/v1/browse', 'playlist-page-2', playlistContinuation);

        const options = { videoLimit: 2, fetchAll: false };
        const expected = {
            playlist: expect.objectContaining({
                id: PLAYLIST_ID,
                title: 'Late Night Karaoke',
                videoCount: 3,
            }),
            videos: [
                mappedVideo(FIRST_VIDEO, 'Night Drive'),
                mappedVideo(SECOND_VIDEO, 'After Hours'),
            ],
        };
        await expectJson(
            await post('/playlist', {
                playlistUrlOrId: `https://www.youtube.com/watch_videos?video_ids=${FIRST_VIDEO},${SECOND_VIDEO}`,
                ...options,
            }),
            200,
            expected,
        );

        upstream.clear();
        await expectJson(
            await post('/playlist', { playlistUrlOrId: PLAYLIST_ID, ...options }),
            200,
            expected,
        );
    });

    it('does not cache a playlist that reports videos but returns no rows', async () => {
        fixture('/youtubei/v1/browse', `VL${PLAYLIST_ID}`, playlistBrowse(false));

        const body = { playlistUrlOrId: PLAYLIST_ID, videoLimit: 1 };
        await expectJson(await post('/playlist', body), 200, {
            playlist: expect.objectContaining({
                id: PLAYLIST_ID,
                title: 'Late Night Karaoke',
                videoCount: 3,
            }),
            videos: [],
        });

        fixture('/youtubei/v1/browse', `VL${PLAYLIST_ID}`, playlistBrowse());
        await expectJson(await post('/playlist', body), 200, {
            playlist: expect.objectContaining({
                id: PLAYLIST_ID,
                title: 'Late Night Karaoke',
                videoCount: 3,
            }),
            videos: [mappedVideo(FIRST_VIDEO, 'Night Drive')],
        });
    });

    it('loads all playlist pages by default and reuses the full result for a preview', async () => {
        fixture('/youtubei/v1/browse', `VL${PLAYLIST_ID}`, playlistBrowse());
        fixture('/youtubei/v1/browse', 'playlist-page-2', playlistContinuation);

        const playlist = expect.objectContaining({
            id: PLAYLIST_ID,
            title: 'Late Night Karaoke',
            videoCount: 3,
        });
        const first = mappedVideo(FIRST_VIDEO, 'Night Drive');
        await expectJson(await post('/playlist', { playlistUrlOrId: PLAYLIST_ID }), 200, {
            playlist,
            videos: [
                first,
                mappedVideo(SECOND_VIDEO, 'After Hours'),
                mappedVideo(THIRD_VIDEO, 'City Lights'),
            ],
        });

        upstream.clear();
        await expectJson(
            await post('/playlist', { playlistUrlOrId: PLAYLIST_ID, videoLimit: 1 }),
            200,
            {
                playlist,
                videos: [first],
            },
        );
    });

    it('returns the playlist error when a shared video URL has no playlist redirect', async () => {
        upstream.set(
            `www.youtube.com/watch_videos ${FIRST_VIDEO}`,
            () => new Response(null, { status: 404 }),
        );

        const response = await post('/playlist', {
            playlistUrlOrId: `https://www.youtube.com/watch_videos?video_ids=${FIRST_VIDEO}`,
        });
        expect(response.status).toBe(500);
        expect(await response.text()).toBe('Invalid playlist URL');
    });

    it('returns embed decisions in input order, including duplicate IDs, and caches both outcomes', async () => {
        for (const host of ['www.youtube-nocookie.com', 'www.youtube.com']) {
            upstream.set(
                `${host}/embed/${FIRST_VIDEO} `,
                () =>
                    new Response(
                        '<script>var data = {"previewPlayabilityStatus":{"status":"OK"}};</script>',
                    ),
            );
            upstream.set(
                `${host}/embed/${SECOND_VIDEO} `,
                () =>
                    new Response(
                        '<script>var data = {"previewPlayabilityStatus":{"status":"UNPLAYABLE"}};</script>',
                    ),
            );
        }

        const body = { videoIds: [SECOND_VIDEO, FIRST_VIDEO, SECOND_VIDEO] };
        const expected = [
            { videoId: SECOND_VIDEO, canEmbed: false },
            { videoId: FIRST_VIDEO, canEmbed: true },
            { videoId: SECOND_VIDEO, canEmbed: false },
        ];
        await expectJson(await post('/check-embeddable', body), 200, expected);
        upstream.clear();
        await expectJson(await post('/check-embeddable', body), 200, expected);
    });
});
