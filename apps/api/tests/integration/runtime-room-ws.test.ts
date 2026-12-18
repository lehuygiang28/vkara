import { EventEmitter } from 'node:events';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { ErrorCode, observePlayback, type ServerMessage } from '@vkara/room';
import type { ClientMessage } from '@vkara/validators/ws/client-message';

import { loadRoom, requireRoom, writeRoom } from '@/utils/room-store';
import { captureUnexpected } from '@/sentry';
import { offlineRedis, song } from './runtime-fixtures';

const origin = 'https://karaoke.example';
const initialObservation = { playbackEpoch: 0, revision: 0 };

vi.mock('@/redis', async () => ({ redis: (await import('./runtime-fixtures')).offlineRedis }));
vi.mock('../../src/redis', async () => ({
    redis: (await import('./runtime-fixtures')).offlineRedis,
}));
const youtubeJobs = vi.hoisted(() => ({
    add: vi.fn().mockResolvedValue(undefined),
    run: vi.fn<() => Promise<void>>(),
}));
vi.mock('bullmq', () => ({
    Queue: class {
        add = youtubeJobs.add;
    },
    Worker: class extends EventEmitter {
        constructor(name: string, run: () => Promise<void>) {
            super();
            if (name === 'search-instance-cleanup') youtubeJobs.run.mockImplementation(run);
        }
    },
}));
vi.mock('ioredis', () => ({
    default: function Redis() {
        return { ...offlineRedis, on() {} };
    },
}));
vi.mock('@/env', () => ({
    env: { NODE_ENV: 'test', PORT: 0, CORS_ORIGINS: 'https://karaoke.example' },
}));
const startupFailures = vi.hoisted(() => ({
    cleanup: new Error('cleanup queue unavailable'),
    report: new Error('report queue unavailable'),
}));
vi.mock('@/queues/cleanup', () => ({
    scheduleCleanupJobs: vi.fn().mockRejectedValue(startupFailures.cleanup),
}));
vi.mock('@/queues/hourly-report', () => ({
    scheduleHourlyReportJob: vi.fn().mockRejectedValue(startupFailures.report),
}));
vi.mock('@/sentry', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/sentry')>()),
    captureUnexpected: vi.fn(),
}));
vi.mock('@vkara/tiktok/browser-pool', () => ({ closeSharedTikTokPool: async () => {} }));
vi.mock('@/modules/youtube/resolve-embed-playability', () => ({
    checkEmbeddable: async (_redis: unknown, id: string) => id !== 'blocked0001',
    filterYouTubeVideosByEmbeddability: async (
        _redis: unknown,
        videos: ReturnType<typeof song>[],
    ) => videos.filter((video) => video.id !== 'blocked0001'),
}));
vi.mock('@/modules/youtube/fetch-playlist-details-cached', () => ({
    resolvePlaylistDetails: vi.fn(),
}));

import { resolvePlaylistDetails } from '@/modules/youtube/fetch-playlist-details-cached';
import { searchInstances } from '@/modules/youtube/cache';
import { Client, SearchResult } from 'youtubei';

type Upgrade = {
    headers?: HeadersInit;
    data: {
        open(socket: Socket): Promise<void>;
        message(socket: Socket, wire: string): Promise<void>;
        close(socket: Socket, code: number, reason: string): Promise<void>;
    };
};

type Socket = ReturnType<typeof makeSocket>;
type Command = ClientMessage extends infer Message
    ? Message extends ClientMessage
        ? Omit<Message, 'id' | 'timestamp'>
        : never
    : never;

const deliveries = new Map<Set<string>, (wire: string) => void>();
let pendingUpgrade: Upgrade | undefined;

function makeSocket(upgrade: Upgrade) {
    const messages: ServerMessage[] = [];
    const subscriptions = new Set<string>();
    const send = (wire: string) => messages.push(JSON.parse(wire));
    deliveries.set(subscriptions, send);
    return {
        data: upgrade.data,
        messages,
        subscriptions,
        remoteAddress: '127.0.0.1',
        send,
        subscribe: (topic: string) => subscriptions.add(topic),
        unsubscribe: (topic: string) => subscriptions.delete(topic),
        isSubscribed: (topic: string) => subscriptions.has(topic),
        sendText() {},
        sendBinary() {},
        publishText() {},
        publishBinary() {},
        close() {},
        terminate() {},
        cork(callback: () => void) {
            callback();
        },
    };
}

let runtime: typeof import('@/server');
const signals: Array<'SIGINT' | 'SIGTERM' | 'SIGQUIT'> = ['SIGINT', 'SIGTERM', 'SIGQUIT'];
const removeListeners: Array<() => void> = [];

beforeAll(async () => {
    const listeners = (event: (typeof signals)[number] | 'beforeExit') => {
        const snapshot: readonly unknown[] =
            event === 'beforeExit' ? process.listeners('beforeExit') : process.listeners(event);
        return () => {
            if (event === 'beforeExit') {
                for (const listener of process.listeners('beforeExit')) {
                    if (!snapshot.includes(listener)) process.off('beforeExit', listener);
                }
            } else {
                for (const listener of process.listeners(event)) {
                    if (!snapshot.includes(listener)) process.off(event, listener);
                }
            }
        };
    };
    removeListeners.push(...[...signals, 'beforeExit' as const].map(listeners));
    vi.stubGlobal('Bun', {
        env: process.env,
        gc() {},
        serve() {
            return {
                reload() {},
                async stop() {},
                requestIP: () => ({ address: '127.0.0.1' }),
                upgrade(_request: Request, options: Upgrade) {
                    pendingUpgrade = options;
                    return true;
                },
                publish(topic: string, wire: string) {
                    for (const [subscriptions, send] of deliveries) {
                        if (subscriptions.has(topic)) send(wire);
                    }
                },
            };
        },
    });
    runtime = await import('@/server');
});

beforeEach(() => {
    offlineRedis.reset();
    deliveries.clear();
    runtime.wsConnections.clear();
});

afterAll(async () => {
    try {
        if (runtime?.wsServer.server) await runtime.wsServer.stop(true);
    } finally {
        for (const remove of removeListeners) remove();
        vi.unstubAllGlobals();
    }
});

function upgradeRequest(requestOrigin: string) {
    return new Request('http://localhost/ws', {
        headers: { upgrade: 'websocket', origin: requestOrigin },
    });
}

function messageOf<T extends ServerMessage['type']>(messages: ServerMessage[], type: T) {
    const message = messages.find(
        (item): item is Extract<ServerMessage, { type: T }> => item.type === type,
    );
    if (!message)
        throw new Error(
            `Expected ${type}, received ${messages.map((item) => item.type).join(', ')}`,
        );
    return message;
}

async function connect() {
    pendingUpgrade = undefined;
    await runtime.wsServer.handle(upgradeRequest(origin));
    const upgrade = takeUpgrade();
    if (!upgrade) throw new Error('No WebSocket upgrade');
    const socket = makeSocket(upgrade);
    await socket.data.open(socket);
    expect(socket.messages).toEqual([{ type: 'pong' }]);
    return {
        ...socket,
        headers: new Headers(upgrade.headers),
        receive: (body: object) => socket.data.message(socket, JSON.stringify(body)),
        async command(body: Command, id: string = crypto.randomUUID()) {
            const start = socket.messages.length;
            await socket.data.message(
                socket,
                JSON.stringify({ ...body, id, timestamp: Date.now() }),
            );
            return socket.messages.slice(start);
        },
        async disconnect() {
            await socket.data.close(socket, 1000, '');
            deliveries.delete(socket.subscriptions);
        },
    };
}

function takeUpgrade() {
    return pendingUpgrade;
}

it('mounts HTTP and WebSocket routes and correlates public protocol errors and acknowledgements', async () => {
    const http = (path: string) => runtime.wsServer.handle(new Request(`http://localhost${path}`));
    vi.stubEnv('VKARA_IDLE_PLAYLIST_URL', 'https://youtube.com/playlist?list=PL_custom-123456789');
    try {
        const config = await http('/config');
        expect(config.status).toBe(200);
        expect(await config.json()).toMatchObject({
            idlePlaylist: { type: 'playlist', listId: 'PL_custom-123456789' },
        });
    } finally {
        vi.unstubAllEnvs();
    }
    expect((await http('/debug-sentry')).status).toBe(404);
    const commands = await http('/url-commands/session');
    expect(commands.status).toBe(401);
    expect(await commands.json()).toMatchObject({ error: 'roomUnavailable' });
    pendingUpgrade = undefined;
    const rejected = await runtime.wsServer.handle(upgradeRequest('https://other.example'));
    expect(rejected.status).toBe(403);
    expect(takeUpgrade()).toBeUndefined();
    const client = await connect();
    expect(client.headers.get('access-control-allow-origin')).toBe(origin);
    const health = await http('/health');
    expect(await health.json()).toMatchObject({ status: 'ok', runtime: { wsConnections: 1 } });
    await client.receive({ type: 'setVolume', volume: 'loud' });
    expect(client.messages.at(-1)).toEqual({
        type: 'errorWithCode',
        code: ErrorCode.INVALID_MESSAGE,
    });
    expect(await client.command({ type: 'ping', requiresAck: true }, 'ping-1')).toEqual([
        { type: 'ack', messageId: 'ping-1' },
        { type: 'pong' },
    ]);
    expect(await client.command({ type: 'pause', observation: initialObservation }, 'pause-1')).toMatchObject([
        { type: 'errorWithCode', code: ErrorCode.NOT_IN_ROOM, requestId: 'pause-1' },
    ]);
    await client.disconnect();
    expect(runtime.wsConnections.size).toBe(0);
});

it('reports each failed background scheduler without preventing readiness', async () => {
    await vi.waitFor(() => {
        expect(captureUnexpected).toHaveBeenCalledWith(startupFailures.cleanup, {
            tags: { area: 'queue', op: 'schedule', queue: 'room-cleanup' },
        });
        expect(captureUnexpected).toHaveBeenCalledWith(startupFailures.report, {
            tags: { area: 'queue', op: 'schedule', queue: 'service-hourly-report' },
        });
    });
    const response = await runtime.wsServer.handle(new Request('http://localhost/health'));
    expect(await response.json()).toMatchObject({ status: 'ok' });
});

it('registers the recurring search cache cleanup and evicts stale continuations', async () => {
    await vi.waitFor(() =>
        expect(youtubeJobs.add).toHaveBeenCalledWith(
            'cleanup',
            {},
            {
                repeat: { pattern: '*/5 * * * *' },
            },
        ),
    );
    const instance = new SearchResult<'video'>({ client: new Client() });
    searchInstances.set('expired', { instance, timestamp: 0 });
    searchInstances.set('active', { instance, timestamp: Date.now() });
    try {
        await youtubeJobs.run();
        expect(searchInstances.has('expired')).toBe(false);
        expect(searchInstances.has('active')).toBe(true);
    } finally {
        searchInstances.clear();
    }
});

it('keeps HTTP health available and reports degraded readiness when Redis rejects PING', async () => {
    const ping = vi
        .spyOn(offlineRedis, 'ping')
        .mockRejectedValueOnce(new Error('Redis unavailable'));
    try {
        const response = await runtime.wsServer.handle(new Request('http://localhost/health'));
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
            status: 'degraded',
            checks: { redis: 'down' },
        });
    } finally {
        ping.mockRestore();
    }
});

it('redacts a transient storage failure on the wire and always removes a disconnected socket', async () => {
    const client = await connect();
    const failure = new Error('fixture storage connection failed');
    const lookup = vi.spyOn(offlineRedis, 'hgetall').mockRejectedValue(failure);
    try {
        expect(await client.command({ type: 'pause', observation: initialObservation })).toEqual([
            { type: 'error', message: 'An unexpected error occurred' },
        ]);
        expect(await client.command({ type: 'ping' })).toEqual([{ type: 'pong' }]);
        await client.disconnect();
        expect(runtime.wsConnections.size).toBe(0);
        for (const op of ['message', 'disconnect']) {
            expect(captureUnexpected).toHaveBeenCalledWith(failure, {
                tags: { area: 'ws', op },
                extras: { clientId: expect.any(String) },
            });
        }
    } finally {
        lookup.mockRestore();
    }
});

it('reports an outbound socket failure without throwing or removing the connection', async () => {
    const client = await connect();
    const [ws] = runtime.wsConnections.values();
    if (!ws) throw new Error('Expected an open connection');
    const failure = new Error('device went offline during send');
    const send = vi.spyOn(ws, 'send').mockImplementationOnce(() => {
        throw failure;
    });
    try {
        expect(() => runtime.sendToClient(ws, { type: 'pong' })).not.toThrow();
        expect(captureUnexpected).toHaveBeenCalledWith(failure, {
            tags: { area: 'ws', op: 'send' },
            extras: { clientId: ws.id, messageType: 'pong' },
            level: 'warning',
        });
        expect(runtime.wsConnections.get(ws.id)).toBe(ws);
    } finally {
        send.mockRestore();
        await client.disconnect();
    }
});

it('persists room bindings, enforces the lock for new members and preserves the disconnected seat', async () => {
    const tv = await connect();
    const owner = messageOf(
        await tv.command({ type: 'createRoom', isTvClient: true, password: 'party' }),
        'roomJoined',
    );
    const roomId = owner.room.id;
    expect(owner.room).not.toHaveProperty('password');
    expect(owner.room).not.toHaveProperty('guestSession');
    expect(owner.yourParticipantId).toBe(owner.room.hostDeviceId);

    const remote = await connect();
    expect(
        messageOf(
            await remote.command({ type: 'joinRoom', roomId, password: 'wrong' }),
            'errorWithCode',
        ).code,
    ).toBe(ErrorCode.INCORRECT_PASSWORD);
    const remoteJoin = messageOf(
        await remote.command({ type: 'joinRoom', roomId, password: 'party' }),
        'roomJoined',
    );
    const { yourParticipantId: participantId, resumeToken, yourId } = remoteJoin;
    if (!participantId || !resumeToken) throw new Error('Expected a resumable seat');
    expect(await offlineRedis.hgetall(`client:${yourId}`)).toEqual({
        roomId,
        deviceId: participantId,
    });
    expect(remoteJoin.room.participants[participantId]?.role).toBe('host');
    expect(JSON.stringify(await requireRoom(roomId))).not.toContain(resumeToken);
    expect(JSON.stringify(tv.messages)).not.toContain(resumeToken);

    const guest = await connect();
    const joined = messageOf(
        await guest.command({ type: 'joinRoom', roomId, password: 'party' }),
        'roomJoined',
    );
    expect(messageOf(await guest.command({ type: 'closeRoom' }), 'errorWithCode').code).toBe(
        ErrorCode.NOT_HOST,
    );
    expect(messageOf(await remote.command({ type: 'lockRoom' }), 'roomUpdate').room.locked).toBe(
        true,
    );
    const returning = await connect();
    expect(
        messageOf(
            await returning.command({ type: 'joinRoom', roomId, password: 'party' }),
            'errorWithCode',
        ).code,
    ).toBe(ErrorCode.ROOM_LOCKED);

    await remote.disconnect();
    expect(await offlineRedis.hgetall(`client:${yourId}`)).toEqual({});
    expect((await requireRoom(roomId)).participants[participantId]?.connectionIds).toEqual([]);
    const restored = messageOf(
        await returning.command({
            type: 'reJoinRoom',
            roomId,
            resume: { participantId, token: resumeToken },
        }),
        'roomJoined',
    );
    expect(restored.yourParticipantId).toBe(participantId);
    expect(restored.yourId).not.toBe(yourId);
    expect(restored.resumeToken).toBeUndefined();
    expect(
        messageOf(await returning.command({ type: 'unlockRoom' }), 'roomUpdate').room.locked,
    ).toBe(false);
    messageOf(await returning.command({ type: 'leaveRoom' }), 'leftRoom');
    expect((await requireRoom(roomId)).participants[participantId]).toBeUndefined();
    expect((await requireRoom(roomId)).participants[joined.yourParticipantId ?? '']?.role).toBe(
        'host',
    );
    messageOf(await guest.command({ type: 'closeRoom' }), 'roomClosed');
    expect(await loadRoom(roomId)).toBeNull();
    expect(await offlineRedis.hgetall(`client:${owner.yourId}`)).toEqual({});
});

it('broadcasts playback and preferences in order and ignores late updates for the previous song', async () => {
    const tv = await connect();
    const { room } = messageOf(
        await tv.command({ type: 'createRoom', isTvClient: true }),
        'roomJoined',
    );
    const remote = await connect();
    const { yourId } = messageOf(
        await remote.command({ type: 'joinRoom', roomId: room.id }),
        'roomJoined',
    );
    const a = song('karaoke0001');
    const b = song('karaoke0002');
    await tv.command({ type: 'addVideo', video: a });
    await remote.command({ type: 'seek', time: 12, playbackEpoch: 1, commandId: `${crypto.randomUUID()}:1` });
    await remote.command({ type: 'pause', observation: { playbackEpoch: 1, revision: 1 } });
    expect(tv.messages.slice(-3)).toEqual([
        { type: 'playbackSeeked', currentTime: 12, videoId: a.id, sender: yourId, command: expect.objectContaining({ kind: 'seek', currentTime: 12 }) },
        expect.objectContaining({ type: 'roomUpdate' }),
        { type: 'pause' },
    ]);
    expect(await requireRoom(room.id)).toMatchObject({ currentTime: 12, isPlaying: false });
    await remote.command({ type: 'play' });
    expect(tv.messages.at(-1)).toEqual({ type: 'play' });
    await remote.command({ type: 'setShowQRInPlayer', show: false });
    await remote.command({ type: 'setCaptionsEnabled', enabled: true });
    await remote.command({ type: 'setCaptionsLanguage', languageCode: ' vi ' });
    expect(
        messageOf(await remote.command({ type: 'setVolume', volume: 140 }), 'volumeChanged').volume,
    ).toBe(100);
    const tracks = [{ languageCode: 'vi', displayName: 'Vietnamese' }];
    await tv.command({ type: 'syncCaptionTracks', videoId: a.id, tracks });
    expect(await requireRoom(room.id)).toMatchObject({
        captionTracks: tracks,
        captionTracksVideoId: a.id,
        captionsEnabled: true,
        captionsLanguage: 'vi',
        showQRInPlayer: false,
        volume: 100,
    });

    await remote.command({ type: 'playNow', video: b });
    await tv.command({ type: 'syncCaptionTracks', videoId: a.id, tracks });
    expect(
        await tv.command({ type: 'syncPlaybackPosition', videoId: a.id, time: 60, force: true, observation: { playbackEpoch: 1, revision: 1 } }),
    ).toEqual([]);
    expect(await requireRoom(room.id)).toMatchObject({
        playingNow: { id: b.id },
        currentTime: 0,
        captionTracks: [],
    });
    expect(
        await tv.command({ type: 'syncPlaybackPosition', videoId: b.id, time: 4, force: true, observation: { playbackEpoch: 2, revision: 0 } }),
    ).toEqual([{ type: 'currentTimeChanged', currentTime: 4, videoId: b.id, observation: { playbackEpoch: 2, revision: 0 } }]);
    expect(tv.messages.at(-1)).toMatchObject({ type: 'currentTimeChanged', currentTime: 4, videoId: b.id });
    messageOf(await remote.command({ type: 'replay', playbackEpoch: 2 }), 'replay');
    expect(await requireRoom(room.id)).toMatchObject({ currentTime: 0, isPlaying: true });
});

it('rejoins with only the latest explicit command and invalidates it on a track reset', async () => {
    const tv = await connect();
    const { room, yourParticipantId, resumeToken } = messageOf(await tv.command({ type: 'createRoom', isTvClient: true }), 'roomJoined');
    if (!yourParticipantId || !resumeToken) throw new Error('Missing resume credentials');
    const remote = await connect();
    await remote.command({ type: 'joinRoom', roomId: room.id });
    const video = song('karaoke0001');
    const other = song('karaoke0002');
    await tv.command({ type: 'addVideo', video });
    const playbackEpoch = 1;
    const prefix = crypto.randomUUID();
    await tv.disconnect();
    for (const [time, sequence] of [[30, 1], [31, 2], [30, 3]] as const) {
        const commandId = `${prefix}:${sequence}`;
        const event = messageOf(await remote.command({ type: 'seek', time, commandId, playbackEpoch }), 'playbackSeeked');
        expect(event.command).toMatchObject({ commandId, currentTime: time });
    }
    await remote.command({ type: 'syncPlaybackPosition', videoId: video.id, force: true, time: 56, observation: { playbackEpoch, revision: 3 } });
    const returning = await connect();
    const joined = messageOf(await returning.command({ type: 'reJoinRoom', roomId: room.id, resume: { participantId: yourParticipantId, token: resumeToken } }), 'roomJoined');
    expect(joined.room).toMatchObject({
        currentTime: 56,
        playbackEpoch,
        latestPlaybackCommand: { kind: 'seek', commandId: `${prefix}:3`, roomId: room.id, videoId: video.id, playbackEpoch, revision: 3, currentTime: 30 },
    });
    const start = remote.messages.length;
    const observation = { playbackEpoch, revision: 3 };
    await Promise.all([
        remote.command({ type: 'replay', commandId: `${prefix}:4`, playbackEpoch }),
        remote.command({ type: 'syncPlaybackPosition', videoId: video.id, time: 57, force: true, observation }),
        remote.command({ type: 'pause', observation }, 'crossed-pause'),
        remote.command({ type: 'seek', time: 31, commandId: `${prefix}:5`, playbackEpoch }),
        remote.command({ type: 'syncPlaybackPosition', videoId: video.id, time: 57, force: true, observation: { playbackEpoch, revision: 4 } }),
    ]);
    const events = remote.messages.slice(start);
    expect(messageOf(events, 'replay').command).toMatchObject({ commandId: `${prefix}:4`, playbackEpoch, revision: 4, currentTime: 0 });
    const seek = messageOf(events, 'playbackSeeked').command;
    expect(seek).toMatchObject({ commandId: `${prefix}:5`, playbackEpoch, revision: 5, currentTime: 31 });
    expect(events.filter(({ type }) => type !== 'roomUpdate').map(({ type }) => type)).toEqual(['replay', 'errorWithCode', 'playbackSeeked']);
    expect(messageOf(events, 'errorWithCode')).toMatchObject({ code: ErrorCode.INVALID_MESSAGE, requestId: 'crossed-pause' });
    expect(await requireRoom(room.id)).toMatchObject({ currentTime: 31, isPlaying: true, latestPlaybackCommand: seek });

    const currentObservation = { playbackEpoch, revision: 5 };
    expect(await returning.command({ type: 'syncPlaybackPosition', videoId: video.id, time: 35, force: true, observation: currentObservation })).toEqual([
        { type: 'currentTimeChanged', currentTime: 35, videoId: video.id, observation: currentObservation },
    ]);
    const playNow = await remote.command({ type: 'playNow', video });
    expect(messageOf(playNow, 'replay').command).toMatchObject({ playbackEpoch, revision: 6, currentTime: 0 });
    await remote.command({ type: 'playNow', video: other });
    await remote.command({ type: 'playNow', video });
    expect(await returning.command({ type: 'syncPlaybackPosition', videoId: video.id, time: 35, force: true, observation: currentObservation })).toEqual([]);
    expect(messageOf(await remote.command({ type: 'seek', time: 31, commandId: `${prefix}:6`, playbackEpoch }), 'errorWithCode').code).toBe(ErrorCode.INVALID_MESSAGE);
    expect(await requireRoom(room.id)).toMatchObject({ playbackEpoch: 3, latestPlaybackCommand: null, currentTime: 0 });
});

it.each(['seek', 'replay', 'play-now replay'] as const)('does not reapply %s after a newer command from another device', async (kind) => {
    const tv = await connect();
    const { room, yourParticipantId, resumeToken } = messageOf(
        await tv.command({ type: 'createRoom', isTvClient: true }), 'roomJoined',
    );
    if (!yourParticipantId || !resumeToken) throw new Error('Missing resume credentials');
    const remote = await connect();
    await remote.command({ type: 'joinRoom', roomId: room.id });
    await tv.command({ type: 'addVideo', video: song('karaoke0001') });
    const playbackEpoch = 1;
    const prefix = crypto.randomUUID();
    const commandId = `${prefix}:2`;
    const a: Command = kind === 'seek'
        ? { type: 'seek', time: 12, playbackEpoch, commandId }
        : { type: 'replay', playbackEpoch, ...(kind === 'replay' ? { commandId } : {}) };
    const envelopeId = crypto.randomUUID();
    await tv.command(a, envelopeId);
    const b = messageOf(await remote.command({ type: 'seek', time: 35, playbackEpoch, commandId: `${crypto.randomUUID()}:1` }), 'playbackSeeked').command;
    await remote.command({ type: 'pause', observation: { playbackEpoch, revision: 2 } });
    await tv.disconnect();
    const returning = await connect();
    const joined = messageOf(await returning.command({ type: 'reJoinRoom', roomId: room.id, resume: { participantId: yourParticipantId, token: resumeToken } }), 'roomJoined');
    expect(joined.room).not.toHaveProperty('playbackCommandLedger');
    const before = await offlineRedis.get(`room:${room.id}`);
    const remoteEvents = remote.messages.length;
    expect(await returning.command(a, kind === 'play-now replay' ? envelopeId : undefined)).toEqual([]);
    if (kind !== 'play-now replay') {
        expect(await returning.command({ type: 'replay', playbackEpoch, commandId: `${prefix}:1` })).toEqual([]);
    }
    expect(remote.messages).toHaveLength(remoteEvents);
    expect(await offlineRedis.get(`room:${room.id}`)).toBe(before);
    expect(await requireRoom(room.id)).toMatchObject({ currentTime: 35, isPlaying: false, latestPlaybackCommand: b });
});

it('rejects untagged mutations after the same video becomes current again', async () => {
    const client = await connect();
    const { room } = messageOf(await client.command({ type: 'createRoom' }), 'roomJoined');
    const video = song('karaoke0001');
    await client.command({ type: 'playNow', video });
    const previous = observePlayback(await requireRoom(room.id));
    await client.command({ type: 'playNow', video: song('karaoke0002') });
    await client.command({ type: 'playNow', video });
    const before = await offlineRedis.get(`room:${room.id}`);
    for (const payload of [
        { type: 'pause' },
        { type: 'syncPlaybackPosition', videoId: video.id, time: 42, force: true },
        { type: 'syncTikTokPhotoIndex', videoId: video.id, index: 2, maxIndex: 4 },
        { type: 'seek', time: 42, commandId: `${crypto.randomUUID()}:1` },
        { type: 'replay' },
    ]) {
        await client.receive({ ...payload, id: 'late', timestamp: Date.now() });
        expect(client.messages.at(-1)).toMatchObject({ type: 'errorWithCode', code: ErrorCode.INVALID_MESSAGE });
    }
    expect(await client.command({ type: 'pause', observation: previous }, 'stale-pause')).toMatchObject([
        { type: 'errorWithCode', code: ErrorCode.INVALID_MESSAGE, requestId: 'stale-pause' },
    ]);
    expect(await client.command({ type: 'syncTikTokPhotoIndex', videoId: video.id, index: 2, maxIndex: 4, observation: previous })).toEqual([]);
    expect(await offlineRedis.get(`room:${room.id}`)).toBe(before);
});

it('commits a command only once when two sockets of the same seat deliver it concurrently', async () => {
    const first = await connect();
    const { room, yourParticipantId, resumeToken } = messageOf(await first.command({ type: 'createRoom' }), 'roomJoined');
    if (!yourParticipantId || !resumeToken) throw new Error('Missing resume credentials');
    await first.command({ type: 'playNow', video: song('karaoke0001') });
    const second = await connect();
    await second.command({ type: 'reJoinRoom', roomId: room.id, resume: { participantId: yourParticipantId, token: resumeToken } });
    const a = { type: 'seek', time: 18, playbackEpoch: 1, commandId: `${crypto.randomUUID()}:1` } satisfies Command;
    const start = first.messages.length;
    await Promise.all([first.command(a), second.command(a)]);
    expect(first.messages.slice(start).filter(({ type }) => type === 'playbackSeeked')).toHaveLength(1);
    expect(await requireRoom(room.id)).toMatchObject({ currentTime: 18, latestPlaybackCommand: { commandId: a.commandId, revision: 1 } });
});

it('does not evict high-water marks when an occurrence reaches its sender limit', async () => {
    const client = await connect();
    const { room } = messageOf(await client.command({ type: 'createRoom' }), 'roomJoined');
    await client.command({ type: 'playNow', video: song('karaoke0001') });
    const seek = { type: 'seek', time: 12, playbackEpoch: 1 } as const;
    const first = crypto.randomUUID();
    for (const prefix of [first, ...Array.from({ length: 255 }, () => crypto.randomUUID())]) {
        messageOf(await client.command({ ...seek, commandId: `${prefix}:1` }), 'playbackSeeked');
    }
    expect(messageOf(await client.command({ ...seek, commandId: `${crypto.randomUUID()}:1` }), 'errorWithCode').code).toBe(ErrorCode.INVALID_MESSAGE);
    expect(await client.command({ ...seek, commandId: `${first}:1` })).toEqual([]);
    expect(messageOf(await client.command({ ...seek, commandId: `${first}:2` }), 'playbackSeeked').command?.revision).toBe(257);
    expect(await requireRoom(room.id)).toMatchObject({ latestPlaybackCommand: { revision: 257 } });
    await client.command({ type: 'playNow', video: song('karaoke0002') });
    expect(messageOf(await client.command({ ...seek, playbackEpoch: 2, commandId: `${crypto.randomUUID()}:1` }), 'playbackSeeked').command?.revision).toBe(1);
});

it('invalidates a pre-ledger command before exposing a room snapshot', async () => {
    const client = await connect();
    const { room } = messageOf(await client.command({ type: 'createRoom' }), 'roomJoined');
    const video = song('karaoke0001');
    await client.command({ type: 'playNow', video });
    const stored = await requireRoom(room.id);
    const playbackEpoch = 1;
    const commandId = `${crypto.randomUUID()}:1`;
    delete stored.playbackCommandLedger;
    stored.latestPlaybackCommand = { kind: 'seek', commandId, roomId: room.id, videoId: video.id, playbackEpoch, revision: 1, currentTime: 22 };
    stored.currentTime = 40;
    await writeRoom(room.id, stored);
    expect(messageOf(await client.command({ type: 'seek', playbackEpoch, commandId, time: 22 }), 'errorWithCode').code).toBe(ErrorCode.INVALID_MESSAGE);
    const monitor = await connect();
    const joined = messageOf(await monitor.command({ type: 'joinRoom', roomId: room.id }), 'roomJoined');
    expect(joined.room).toMatchObject({ playbackEpoch: 2, latestPlaybackCommand: null, currentTime: 40 });
    expect(JSON.parse((await offlineRedis.get(`room:${room.id}`)) ?? '{}')).toMatchObject({ playbackEpoch: 2, latestPlaybackCommand: null });
});

it('deduplicates the batch, rearranges the queue and advances without archiving an unplayable song', async () => {
    const client = await connect();
    const { room } = messageOf(await client.command({ type: 'createRoom' }), 'roomJoined');
    const [a, b, c, d] = ['karaoke0001', 'karaoke0002', 'karaoke0003', 'karaoke0004'].map(song);
    if (!a || !b || !c || !d) throw new Error('Missing song fixtures');
    const queue = async () => (await requireRoom(room.id)).videoQueue.map(({ id }) => id);
    await client.command({ type: 'addVideos', videos: [a, b, b, song('blocked0001'), c] });
    expect(await queue()).toEqual([b.id, c.id]);
    expect(
        messageOf(await client.command({ type: 'addVideo', video: a }), 'errorWithCode').code,
    ).toBe(ErrorCode.ALREADY_IN_QUEUE);
    expect(
        messageOf(
            await client.command({ type: 'addVideo', video: song('blocked0001') }),
            'errorWithCode',
        ).code,
    ).toBe(ErrorCode.VIDEO_NOT_EMBEDDABLE);
    await client.command({ type: 'moveToTop', videoId: c.id });
    expect(await queue()).toEqual([c.id, b.id]);
    await client.command({ type: 'addVideoAndMoveToTop', video: d });
    expect(await queue()).toEqual([d.id, c.id, b.id]);
    await client.command({ type: 'shuffleQueue' });
    expect((await queue()).sort()).toEqual([b.id, c.id, d.id]);
    await client.command({ type: 'removeVideoFromQueue', videoId: d.id });
    await client.command({ type: 'moveToTop', videoId: c.id });
    await client.command({ type: 'videoFinished' });
    expect(await requireRoom(room.id)).toMatchObject({
        playingNow: { id: c.id },
        historyQueue: [{ id: a.id }],
    });
    expect(await client.command({ type: 'skipUnplayableVideo', videoId: a.id })).toEqual([]);
    expect(
        messageOf(
            await client.command({ type: 'skipUnplayableVideo', videoId: c.id }),
            'errorWithCode',
        ).code,
    ).toBe(ErrorCode.VIDEO_NOT_EMBEDDABLE);
    expect(await requireRoom(room.id)).toMatchObject({
        playingNow: { id: b.id },
        historyQueue: [{ id: a.id }],
    });
    await client.command({ type: 'addVideo', video: d });
    await client.command({ type: 'clearQueue' });
    await client.command({ type: 'clearHistory' });
    expect(await requireRoom(room.id)).toMatchObject({
        playingNow: { id: b.id },
        videoQueue: [],
        historyQueue: [],
    });
});

it('routes a host invite, chat and moderation to the relevant connected participants', async () => {
    const host = await connect();
    const { room } = messageOf(await host.command({ type: 'createRoom' }), 'roomJoined');
    const { joinToken } = messageOf(
        await host.command({ type: 'mintJoinToken' }),
        'joinTokenMinted',
    );
    const guest = await connect();
    const joined = messageOf(
        await guest.command({ type: 'joinRoom', roomId: room.id, joinToken }),
        'roomJoined',
    );
    const targetDeviceId = joined.yourParticipantId;
    if (!targetDeviceId) throw new Error('Expected guest participant ID');
    const outsider = await connect();
    expect(
        messageOf(
            await outsider.command({ type: 'joinRoom', roomId: room.id, joinToken }),
            'errorWithCode',
        ).code,
    ).toBe(ErrorCode.INCORRECT_PASSWORD);
    expect(messageOf(await guest.command({ type: 'claimHost' }), 'errorWithCode').code).toBe(
        ErrorCode.NOT_HOST,
    );
    expect(
        messageOf(
            await guest.command({ type: 'setDisplayName', displayName: ' Singer ' }),
            'roomUpdate',
        ).room.participants[targetDeviceId]?.displayName,
    ).toBe('Singer');
    await guest.command({ type: 'sendMessage', message: 'Ready to sing' });
    expect(host.messages.at(-1)).toEqual({
        type: 'message',
        sender: joined.yourId,
        content: 'Ready to sing',
    });
    expect(outsider.messages.some((item) => item.type === 'message')).toBe(false);

    await host.command({ type: 'promoteParticipant', targetDeviceId });
    expect(guest.messages).toContainEqual({ type: 'youAreHost' });
    expect(messageOf(await guest.command({ type: 'lockRoom' }), 'roomUpdate').room.locked).toBe(
        true,
    );
    await host.command({ type: 'demoteParticipant', targetDeviceId });
    expect(messageOf(await guest.command({ type: 'unlockRoom' }), 'errorWithCode').code).toBe(
        ErrorCode.NOT_HOST,
    );
    await host.command({ type: 'kickParticipant', targetDeviceId });
    expect(guest.messages.at(-1)).toMatchObject({
        type: 'kicked',
        roomId: room.id,
        participantId: targetDeviceId,
    });
    expect(await offlineRedis.hgetall(`client:${joined.yourId}`)).toEqual({});
    expect((await requireRoom(room.id)).participants[targetDeviceId]).toBeUndefined();
});

it('uses autoplay only after the manual queue is empty and clears it on disable', async () => {
    const client = await connect();
    const { room } = messageOf(await client.command({ type: 'createRoom' }), 'roomJoined');
    const a = song('karaoke0001');
    const b = song('karaoke0002');
    const suggested = song('karaoke0003');
    await client.command({ type: 'addVideo', video: a });
    await client.command({ type: 'setAutoPlayNext', enabled: true });
    expect(
        await client.command({ type: 'setAutoPlayCandidate', video: suggested, forVideoId: b.id }),
    ).toEqual([]);
    messageOf(
        await client.command({ type: 'setAutoPlayCandidate', video: suggested, forVideoId: a.id }),
        'roomUpdate',
    );
    await client.command({ type: 'addVideo', video: b });
    await client.command({ type: 'nextVideo' });
    expect(await requireRoom(room.id)).toMatchObject({
        playingNow: { id: b.id },
        autoPlayCandidate: null,
    });
    await client.command({ type: 'setAutoPlayCandidate', video: suggested, forVideoId: b.id });
    await client.command({ type: 'nextVideo' });
    expect(await requireRoom(room.id)).toMatchObject({
        playingNow: { id: suggested.id },
        autoPlayCandidate: null,
    });
    await client.command({ type: 'setAutoPlayCandidate', video: a, forVideoId: suggested.id });
    await client.command({ type: 'setAutoPlayNext', enabled: false });
    await client.command({ type: 'nextVideo' });
    expect(await requireRoom(room.id)).toMatchObject({
        playingNow: null,
        isPlaying: false,
        autoPlayCandidate: null,
    });
});

it('imports playable songs into an idle room and keeps the queue intact on an upstream failure', async () => {
    const client = await connect();
    const { room } = messageOf(await client.command({ type: 'createRoom' }), 'roomJoined');
    const playlist = { id: 'PL-karaoke', title: 'Karaoke night', videoCount: 3 };
    const a = song('karaoke0001');
    const b = song('karaoke0002');
    vi.mocked(resolvePlaylistDetails)
        .mockResolvedValueOnce({ playlist, videos: [a, song('blocked0001'), b] })
        .mockRejectedValueOnce(new Error('Playlist unavailable'));
    const command = { type: 'importPlaylist', playlistUrlOrId: playlist.id } satisfies Command;
    expect(messageOf(await client.command(command), 'roomUpdate').room).toMatchObject({
        playingNow: { id: a.id },
        isPlaying: true,
        videoQueue: [{ id: b.id }],
    });
    expect(messageOf(await client.command(command), 'errorWithCode').code).toBe(
        ErrorCode.INVALID_MESSAGE,
    );
    expect(await requireRoom(room.id)).toMatchObject({
        playingNow: { id: a.id },
        videoQueue: [{ id: b.id }],
    });
});

it('broadcasts photo navigation, ignores stale slide reports and resets the index on song changes', async () => {
    const client = await connect();
    const { room } = messageOf(await client.command({ type: 'createRoom' }), 'roomJoined');
    const photo = {
        ...song('photo000001'),
        source: 'tiktok',
        type: 'photo',
        url: 'https://www.tiktok.com/@karaoke/photo/12345',
        tiktokImageCount: 4,
    } satisfies ReturnType<typeof song>;
    await client.command({ type: 'addVideo', video: photo });
    const navigation = {
        type: 'tiktokNavigatePhoto',
        videoId: photo.id,
        index: 2,
    } satisfies Command;
    expect(await client.command(navigation)).toEqual([
        { type: 'tiktokPhotoIndexChanged', index: 2, maxIndex: 3, videoId: photo.id },
    ]);
    expect(messageOf(await client.command({ ...navigation, index: 4 }), 'errorWithCode').code).toBe(
        ErrorCode.INVALID_MESSAGE,
    );
    const sync = {
        type: 'syncTikTokPhotoIndex',
        videoId: photo.id,
        index: 3,
        maxIndex: 3,
        observation: { playbackEpoch: 1, revision: 0 },
    } satisfies Command;
    expect(await client.command(sync)).toEqual([
        { type: 'tiktokPhotoIndexChanged', index: 3, maxIndex: 3, videoId: photo.id, observation: sync.observation },
    ]);
    expect(await client.command(sync)).toEqual([]);
    await client.command({ type: 'replay', playbackEpoch: 1 });
    expect(await client.command({ ...sync, observation: { playbackEpoch: 1, revision: 0 } })).toEqual([]);
    expect(await requireRoom(room.id)).toMatchObject({ tiktokPhotoIndex: 0, tiktokPhotoMaxIndex: 3 });
    await client.command({ type: 'playNow', video: song('karaoke0001') });
    expect(await client.command(sync)).toEqual([]);
    expect(await requireRoom(room.id)).toMatchObject({
        tiktokPhotoIndex: 0,
        tiktokPhotoMaxIndex: 0,
    });
});
