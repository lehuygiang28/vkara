import { beforeEach, expect, it, vi } from 'vitest';
import { ErrorCode } from '@vkara/room';
import { createTestRoom } from '../../../../packages/room/tests/fixtures/room';
import { generateOnceToken, isOnceToken } from '@vkara/url-commands';
import { z } from 'zod';

import { recordYoutubeFailure } from '@/modules/url-commands/http-guardrails';
import { bindRoomPublisher } from '@/modules/room/room-broadcast';
import { redis } from '@/redis';
import { urlCommandsElysia } from '@/plugins/url-commands.plugin';
import { requireRoom, writeRoom } from '@/utils/room-store';
import { MAX_SESSIONS_PER_IP } from '@/modules/url-commands/agent-session';
import { offlineRedis, song } from './runtime-fixtures';

vi.mock('@/redis', async () => ({ redis: (await import('./runtime-fixtures')).offlineRedis }));
vi.mock('@/env', () => ({ env: { NODE_ENV: 'test' } }));
vi.mock('@/modules/youtube/resolve-embed-playability', () => ({
    checkEmbeddable: async (_redis: unknown, id: string) => id !== 'blocked0001',
}));
vi.mock('@/modules/youtube/search-first-page-items', () => ({
    searchFirstPageItems: vi.fn(),
}));

import { searchFirstPageItems } from '@/modules/youtube/search-first-page-items';

const bind = { roomId: '4821', displayName: 'Queue assistant' };
const password = 'karaoke-night';
const first = song('karaoke0001');
const second = song('karaoke0002');
const third = song('karaoke0003');
const sessionSchema = z.object({ sessionToken: z.string().min(8) }).passthrough();
const mintedSchema = z.object({ joinToken: z.string().min(8) });

async function request(
    route: string,
    status: number,
    body?: object,
    token?: string,
    ip = '192.0.2.1',
): Promise<unknown> {
    const response = await urlCommandsElysia.handle(
        new Request(`http://localhost/url-commands/${route}`, {
            method: body ? 'POST' : 'GET',
            headers: {
                'content-type': 'application/json',
                'x-forwarded-for': ip,
                ...(token ? { authorization: `Bearer ${token}` } : {}),
            },
            body: body ? JSON.stringify(body) : undefined,
        }),
    );
    const data: unknown = await response.json();
    expect(response.status, JSON.stringify(data)).toBe(status);
    return data;
}

beforeEach(async () => {
    offlineRedis.reset();
    await writeRoom(bind.roomId, createTestRoom({ id: bind.roomId, password }));
    vi.mocked(searchFirstPageItems)
        .mockReset()
        .mockImplementation(async (id) => [
            ...[first, second, third].filter((video) => video.id === id),
            song('different01'),
        ]);
    bindRoomPublisher(() => {});
});

it('builds a bound one-shot URL and validates it through the HTTP parser', async () => {
    const result = z.object({ url: z.string().url(), bind: z.unknown() }).parse(
        await request('build-url', 200, {
            origin: 'https://karaoke.example',
            path: '/en',
            command: { queue: first.id },
            bind,
        }),
    );
    expect(result.bind).toEqual(bind);
    const url = new URL(result.url);
    expect(url.pathname).toBe('/en');
    expect(url.searchParams.get('roomId')).toBe(bind.roomId);
    expect(url.searchParams.get('name')).toBe(bind.displayName);
    expect(isOnceToken(url.searchParams.get('once') ?? '')).toBe(true);
    expect(await request('validate', 200, { query: url.search, bind })).toMatchObject({ bind });
    expect(
        await request('build-url', 400, {
            origin: 'https://karaoke.example',
            path: '/en',
            command: { password },
            bind,
        }),
    ).toEqual({ error: 'Refused password in command URL; mint a joinToken' });
    expect(await request('mint-once', 200, { bind })).toEqual({ once: expect.any(String), bind });
    expect(await request('validate', 400, { bind })).toHaveProperty('error.fieldErrors.query');
});

it('admits a single-use invite, serves a redacted bearer snapshot and removes the agent on leave', async () => {
    const ip = '192.0.2.2';
    const denied = await request('session', 401, undefined, undefined, ip);
    const invalid = await request('session', 401, { bind, password: 'wrong' }, undefined, ip);
    expect(invalid).toEqual(denied);
    const { joinToken } = mintedSchema.parse(
        await request('mint-join-token', 200, { bind, password }, undefined, ip),
    );
    const session = sessionSchema.parse(
        await request('session', 200, { bind, joinToken }, undefined, ip),
    );
    expect(session).toMatchObject({ bind, exp: expect.any(Number) });
    expect(await request('session', 401, { bind, joinToken }, undefined, ip)).toEqual(denied);

    const current = await requireRoom(bind.roomId);
    const [agent] = Object.values(current.participants);
    expect(agent).toMatchObject({ displayName: bind.displayName, role: 'member', isAgent: true });
    expect(current.clients).toEqual([]);
    const snapshot = await request('session', 200, undefined, session.sessionToken, ip);
    expect(snapshot).toMatchObject({ bind, room: { id: bind.roomId } });
    expect(snapshot).not.toHaveProperty('room.password');
    expect(snapshot).not.toHaveProperty('room.hostDeviceId');
    expect(JSON.stringify(snapshot)).not.toContain(session.sessionToken);
    if (!agent) throw new Error('Expected stored agent participant');
    expect(JSON.stringify(snapshot)).not.toContain(agent.deviceId);

    expect(
        await request('leave', 200, { bind, sessionToken: session.sessionToken }, undefined, ip),
    ).toEqual({ bind });
    expect((await requireRoom(bind.roomId)).participants).toEqual({});
    expect(await request('session', 401, undefined, session.sessionToken, ip)).toEqual(denied);
});

it('queues, plays, advances and rejects duplicate submissions without changing the room twice', async () => {
    const ip = '192.0.2.3';
    const { sessionToken } = sessionSchema.parse(
        await request('session', 200, { bind, password }, undefined, ip),
    );
    const command = { bind, sessionToken };
    const queue = { ...command, videoId: first.id, once: generateOnceToken() };
    expect(await request('queue', 200, queue, undefined, ip)).toMatchObject({
        room: { playingNow: { id: first.id }, isPlaying: true },
    });
    expect(await request('queue', 409, queue, undefined, ip)).toEqual({ error: 'onceReplay' });
    expect(searchFirstPageItems).toHaveBeenCalledTimes(1);
    await request(
        'queue',
        200,
        { ...queue, videoId: second.id, once: generateOnceToken() },
        undefined,
        ip,
    );
    await request(
        'play',
        200,
        { ...queue, videoId: third.id, once: generateOnceToken() },
        undefined,
        ip,
    );
    const advanced = await request(
        'next',
        200,
        { ...command, once: generateOnceToken() },
        undefined,
        ip,
    );
    const state = {
        playingNow: { id: second.id },
        videoQueue: [],
        historyQueue: [{ id: third.id }, { id: first.id }],
    };
    expect(advanced).toMatchObject({ room: state });
    expect(await requireRoom(bind.roomId)).toMatchObject(state);
});

it('maps expired, unresolved, unavailable and rate-limited requests to stable HTTP errors', async () => {
    const ip = '192.0.2.4';
    const { sessionToken } = sessionSchema.parse(
        await request('session', 200, { bind, password }, undefined, ip),
    );
    const command = { bind, sessionToken };
    expect(await request('play', 400, command, undefined, ip)).toEqual({
        error: 'videoId required',
    });
    expect(
        await request(
            'next',
            400,
            { ...command, once: generateOnceToken(), exp: 1 },
            undefined,
            ip,
        ),
    ).toEqual({ error: ErrorCode.INVALID_MESSAGE });
    expect(
        await request(
            'queue',
            404,
            { ...command, videoId: 'not-found01', once: generateOnceToken() },
            undefined,
            ip,
        ),
    ).toEqual({ error: 'videoUnresolved' });
    for (let i = 0; i < 5; i++) await recordYoutubeFailure(redis);
    expect(
        await request(
            'play',
            503,
            { ...command, videoId: first.id, once: generateOnceToken() },
            undefined,
            ip,
        ),
    ).toEqual({ error: 'upstreamUnavailable' });
    expect(searchFirstPageItems).toHaveBeenCalledTimes(1);
    expect(await requireRoom(bind.roomId)).toMatchObject({ playingNow: null, videoQueue: [] });

    for (let i = 0; i < 5; i++)
        await request('mint-join-token', 200, { bind, password }, undefined, ip);
    expect(await request('mint-join-token', 429, { bind, password }, undefined, ip)).toEqual({
        error: 'rateLimited',
    });
});

it.each([
    ['build-url', 'origin'],
    ['mint-once', 'bind'],
    ['mint-join-token', 'bind'],
    ['session', 'bind'],
    ['leave', 'sessionToken'],
    ['queue', 'sessionToken'],
    ['play', 'sessionToken'],
    ['next', 'sessionToken'],
])('returns a field error for an incomplete %s request', async (route, field) => {
    expect(await request(route, 400, {})).toHaveProperty(`error.fieldErrors.${field}`);
    expect(searchFirstPageItems).not.toHaveBeenCalled();
    expect((await requireRoom(bind.roomId)).participants).toEqual({});
});

it('preserves an unused invite when a room is locked or the session limit is reached', async () => {
    const ip = '192.0.2.5';
    const { joinToken } = mintedSchema.parse(
        await request('mint-join-token', 200, { bind, password }),
    );
    const room = await requireRoom(bind.roomId);
    await writeRoom(bind.roomId, { ...room, locked: true });
    expect(await request('session', 401, { bind, joinToken })).toEqual(
        await request('session', 401),
    );
    await writeRoom(bind.roomId, room);
    const sessions = [];
    for (let i = 0; i < MAX_SESSIONS_PER_IP; i++) {
        sessions.push(
            sessionSchema.parse(await request('session', 200, { bind, password }, undefined, ip)),
        );
    }
    expect(await request('session', 429, { bind, joinToken }, undefined, ip)).toEqual({
        error: 'rateLimited',
    });
    const [session] = sessions;
    if (!session) throw new Error('Expected an active session');
    await request('leave', 200, { bind, sessionToken: session.sessionToken });
    expect(
        await request('session', 200, { bind, joinToken }, undefined, '192.0.2.6'),
    ).toHaveProperty('sessionToken');
});

it('returns stable errors for missing video input, unresolved playback and a deleted room', async () => {
    const { sessionToken } = sessionSchema.parse(await request('session', 200, { bind, password }));
    const command = { bind, sessionToken, once: generateOnceToken() };
    expect(await request('queue', 400, command)).toEqual({ error: 'videoId required' });
    expect(await request('play', 404, { ...command, videoId: '   ' })).toEqual({
        error: 'videoUnresolved',
    });
    expect(searchFirstPageItems).not.toHaveBeenCalled();
    await offlineRedis.del(`room:${bind.roomId}`);
    const denied = await request('session', 401);
    expect(await request('session', 401, undefined, sessionToken)).toEqual(denied);
    expect(await request('leave', 401, command)).toEqual(denied);
});

it('discards a corrupt hydration cache entry and reuses its replacement', async () => {
    const { sessionToken } = sessionSchema.parse(await request('session', 200, { bind, password }));
    await offlineRedis.set(`hydrate:${first.id}`, '{');
    const command = { bind, sessionToken, videoId: first.id };
    for (let i = 0; i < 2; i++) {
        expect(await request('play', 200, { ...command, once: generateOnceToken() })).toMatchObject(
            {
                room: { playingNow: { id: first.id } },
            },
        );
    }
    expect(searchFirstPageItems).toHaveBeenCalledExactlyOnceWith(first.id);
});
