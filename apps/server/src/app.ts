import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { getRequestListener } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { WebSocketServer } from 'ws';
import {
    youtubeCheckEmbeddableBodySchema,
    youtubePlaylistDetailsBodySchema,
    youtubeRelatedBodySchema,
    youtubeSearchBodySchema,
    youtubeSearchSuggestionsBodySchema,
} from '@vkara/validators/youtube/http';
import { ErrorCode } from '@vkara/room';

import type { createRoomActor } from './actor.ts';
import { clientIp } from './client-ip.ts';
import { experimentsEnabledFromEnv } from './config.ts';
import { videoIsEmbeddable } from './embed.ts';
import { readJsonBody } from './http.ts';
import { createSlidingWindow } from './rate-limit.ts';
import {
    playlistDetails,
    relatedVideos,
    searchVideos,
    suggestQueries,
    type PlaylistPayload,
} from './youtube.ts';
import { memoryJsonCache, rememberJson, type JsonCache } from './json-cache.ts';

type Actor = ReturnType<typeof createRoomActor>;

async function fromUpstream(
    c: { json: (body: unknown, status?: number) => Response },
    run: () => Promise<unknown>,
) {
    try {
        return c.json(await run());
    } catch {
        return c.json({ code: 'upstream' }, 502);
    }
}

export function createApp(
    actor: Actor,
    options?: {
        origin?: string;
        requests?: ReturnType<typeof createSlidingWindow>;
        clientRoot?: string;
        search?: typeof searchVideos;
        suggest?: typeof suggestQueries;
        related?: typeof relatedVideos;
        playlist?: (
            playlistUrlOrId: string,
            limits?: { videoLimit?: number; fetchAll?: boolean },
        ) => Promise<PlaylistPayload>;
        cache?: JsonCache;
    },
) {
    const app = new Hono();
    const requests = options?.requests ?? createSlidingWindow(20, 1000);
    const origin = options?.origin ?? 'http://localhost:3000';
    const clientRoot = options?.clientRoot ?? 'apps/client/dist';
    const cache = options?.cache ?? memoryJsonCache();
    const searchTtlSeconds = 120;
    const suggestTtlSeconds = 600;
    const relatedTtlSeconds = 120;

    app.use('*', async (c, next) => {
        if (c.req.method !== 'POST') return next();
        const ip = clientIp({
            cfConnectingIp: c.req.header('cf-connecting-ip'),
            forwardedFor: c.req.header('x-forwarded-for'),
        });
        if (!requests.allow(ip, Date.now())) {
            return c.json({ code: 'invalidMessage' }, 429);
        }
        await next();
    });

    app.get('/health', (c) => c.json({ ok: true }));

    app.get('/config', (c) => c.json({ experimentsEnabled: experimentsEnabledFromEnv() }));

    app.post('/search', async (c) => {
        const body = await readJsonBody(() => c.req.json());
        if (!body.ok) return c.json({ code: 'invalidMessage' }, 400);
        const parsed = youtubeSearchBodySchema.safeParse(body.value);
        if (!parsed.success) return c.json({ code: 'invalidMessage' }, 400);
        return fromUpstream(c, () =>
            rememberJson(
                cache,
                parsed.data.continuation ? null : `yt:search:${parsed.data.query}`,
                searchTtlSeconds,
                () =>
                    (options?.search ?? searchVideos)(parsed.data.query, parsed.data.continuation),
                { store: (page) => page.continuation == null },
            ),
        );
    });

    app.post('/suggestions', async (c) => {
        const body = await readJsonBody(() => c.req.json());
        if (!body.ok) return c.json({ code: 'invalidMessage' }, 400);
        const parsed = youtubeSearchSuggestionsBodySchema.safeParse(body.value);
        if (!parsed.success) return c.json({ code: 'invalidMessage' }, 400);
        return fromUpstream(c, () =>
            rememberJson(cache, `yt:suggest:${parsed.data.query}`, suggestTtlSeconds, () =>
                (options?.suggest ?? suggestQueries)(parsed.data.query),
            ),
        );
    });

    app.post('/related', async (c) => {
        const body = await readJsonBody(() => c.req.json());
        if (!body.ok) return c.json({ code: 'invalidMessage' }, 400);
        const parsed = youtubeRelatedBodySchema.safeParse(body.value);
        if (!parsed.success) return c.json({ code: 'invalidMessage' }, 400);
        return fromUpstream(c, () =>
            rememberJson(
                cache,
                parsed.data.continuation ? null : `yt:related:${parsed.data.videoId}`,
                relatedTtlSeconds,
                () =>
                    (options?.related ?? relatedVideos)(
                        parsed.data.videoId,
                        parsed.data.continuation,
                    ),
                { store: (page) => page.continuation == null },
            ),
        );
    });

    app.post('/playlist', async (c) => {
        const body = await readJsonBody(() => c.req.json());
        if (!body.ok) return c.json({ code: 'invalidMessage' }, 400);
        const parsed = youtubePlaylistDetailsBodySchema.safeParse(body.value);
        if (!parsed.success) return c.json({ code: 'invalidMessage' }, 400);
        return fromUpstream(c, () =>
            (options?.playlist ?? playlistDetails)(parsed.data.playlistUrlOrId, {
                videoLimit: parsed.data.videoLimit,
                fetchAll: parsed.data.fetchAll,
            }),
        );
    });

    app.post('/check-embeddable', async (c) => {
        const body = await readJsonBody(() => c.req.json());
        if (!body.ok) return c.json({ code: 'invalidMessage' }, 400);
        const parsed = youtubeCheckEmbeddableBodySchema.safeParse(body.value);
        if (!parsed.success) return c.json({ code: 'invalidMessage' }, 400);
        return fromUpstream(c, async () => {
            const checks = await Promise.all(
                parsed.data.videoIds.map(async (videoId) => ({
                    videoId,
                    canEmbed: await videoIsEmbeddable(videoId, origin),
                })),
            );
            return checks;
        });
    });

    app.use(
        '*',
        serveStatic({
            root: clientRoot,
            onFound(found, c) {
                if (found.endsWith('.html')) {
                    c.header('Cache-Control', 'no-store, must-revalidate');
                    return;
                }
                c.header('Cache-Control', 'public, max-age=31536000, immutable');
            },
        }),
    );

    app.get('*', async (c) => {
        const html = await readFile(path.join(clientRoot, 'index.html'), 'utf8');
        c.header('Cache-Control', 'no-store, must-revalidate');
        return c.html(html);
    });

    return { app, requests };
}

export function startServer(actor: Actor, port: number, options?: { cache?: JsonCache }) {
    const requests = createSlidingWindow(20, 1000);
    const { app } = createApp(actor, { requests, cache: options?.cache });
    const server = createServer(getRequestListener(app.fetch));
    const sockets = new WebSocketServer({ server, path: '/ws' });

    sockets.on('connection', (socket, request) => {
        const id = randomUUID();
        const forwarded = request.headers['x-forwarded-for'];
        const cf = request.headers['cf-connecting-ip'];
        const ip = clientIp({
            cfConnectingIp: Array.isArray(cf) ? cf[0] : cf,
            forwardedFor: Array.isArray(forwarded) ? forwarded[0] : forwarded,
            socketAddress: request.socket.remoteAddress,
        });
        const send = (payload: string) => {
            if (socket.readyState === socket.OPEN) socket.send(payload);
        };
        actor.attach(id, ip, send);
        socket.on('message', (data) => {
            if (!requests.allow(ip, Date.now())) {
                send(JSON.stringify({ type: 'errorWithCode', code: ErrorCode.INVALID_MESSAGE }));
                return;
            }
            const text = typeof data === 'string' ? data : data.toString();
            let raw: unknown;
            try {
                raw = JSON.parse(text);
            } catch {
                raw = null;
            }
            void actor.handle(id, raw);
        });
        socket.on('close', () => {
            void actor.detach(id);
        });
    });

    server.listen(port);
    return server;
}
