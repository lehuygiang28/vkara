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
import { ErrorCode, type ServerMessage } from '@vkara/room';

import type { createRoomActor } from './actor';
import { experimentsEnabledFromEnv } from './config';
import { videoIsEmbeddable } from './embed';
import { createSlidingWindow } from './rate-limit';
import { playlistVideos, relatedVideos, searchVideos, suggestQueries } from './youtube';

type Actor = ReturnType<typeof createRoomActor>;

export function createApp(
    actor: Actor,
    options?: {
        origin?: string;
        requests?: ReturnType<typeof createSlidingWindow>;
        clientRoot?: string;
    },
) {
    const app = new Hono();
    const requests = options?.requests ?? createSlidingWindow(20, 1000);
    const origin = options?.origin ?? 'http://localhost:3000';
    const clientRoot = options?.clientRoot ?? 'apps/client/dist';

    app.use('*', async (c, next) => {
        if (c.req.method !== 'POST') return next();
        const ip = c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
        if (!requests.allow(ip, Date.now())) {
            return c.json({ code: 'invalidMessage' }, 429);
        }
        await next();
    });

    app.get('/health', (c) => c.json({ ok: true }));

    app.get('/config', (c) => c.json({ experimentsEnabled: experimentsEnabledFromEnv() }));

    app.post('/search', async (c) => {
        const body = youtubeSearchBodySchema.safeParse(await c.req.json());
        if (!body.success) return c.json({ code: 'invalidMessage' }, 400);
        return c.json(await searchVideos(body.data.query, body.data.continuation));
    });

    app.post('/suggestions', async (c) => {
        const body = youtubeSearchSuggestionsBodySchema.safeParse(await c.req.json());
        if (!body.success) return c.json({ code: 'invalidMessage' }, 400);
        return c.json(await suggestQueries(body.data.query));
    });

    app.post('/related', async (c) => {
        const body = youtubeRelatedBodySchema.safeParse(await c.req.json());
        if (!body.success) return c.json({ code: 'invalidMessage' }, 400);
        return c.json(await relatedVideos(body.data.videoId, body.data.continuation));
    });

    app.post('/playlist', async (c) => {
        const body = youtubePlaylistDetailsBodySchema.safeParse(await c.req.json());
        if (!body.success) return c.json({ code: 'invalidMessage' }, 400);
        const videos = await playlistVideos(body.data.playlistUrlOrId);
        return c.json({
            playlist: {
                id: body.data.playlistUrlOrId,
                title: body.data.playlistUrlOrId,
                videoCount: videos.length,
            },
            videos,
        });
    });

    app.post('/check-embeddable', async (c) => {
        const body = youtubeCheckEmbeddableBodySchema.safeParse(await c.req.json());
        if (!body.success) return c.json({ code: 'invalidMessage' }, 400);
        const checks = await Promise.all(
            body.data.videoIds.slice(0, 20).map(async (videoId) => ({
                videoId,
                canEmbed: await videoIsEmbeddable(videoId, origin),
            })),
        );
        return c.json(checks);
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

export function startServer(actor: Actor, port: number) {
    const requests = createSlidingWindow(20, 1000);
    const { app } = createApp(actor, { requests });
    const server = createServer(getRequestListener(app.fetch));
    const sockets = new WebSocketServer({ server, path: '/ws' });

    sockets.on('connection', (socket, request) => {
        const id = randomUUID();
        const forwarded = request.headers['x-forwarded-for'];
        const ip =
            request.headers['cf-connecting-ip']?.toString() ??
            (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim() ??
            request.socket.remoteAddress ??
            'local';
        const send = (message: ServerMessage) => {
            if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
        };
        actor.attach(id, ip, send);
        socket.on('message', (data) => {
            if (!requests.allow(ip, Date.now())) {
                send({ type: 'errorWithCode', code: ErrorCode.INVALID_MESSAGE });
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
