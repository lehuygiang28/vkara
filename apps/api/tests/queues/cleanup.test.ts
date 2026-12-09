import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createTestRoom } from '../../../../packages/room/tests/fixtures/room';
import type { StoredRoom } from '@/modules/room/guest-resume';
import { recordOrphanedClientsRemoved, recordRoomReleased } from '@/modules/stats/service-stats';
import { scheduleCleanupJobs } from '@/queues/cleanup';
import { captureUnexpected } from '@/sentry';

const { register, scan, load, mutate, close, add, worker, redis, logger, sendToClient, publish, phoneWs } =
    vi.hoisted(() => {
        const phoneWs = { id: 'phone', send: vi.fn() };
        return {
            register: vi.fn<(job: () => Promise<unknown>) => void>(),
            scan: vi.fn(),
            load: vi.fn(),
            mutate: vi.fn(),
            close: vi.fn(),
            add: vi.fn(),
            worker: vi.fn<(events: EventEmitter) => void>(),
            redis: { hgetall: vi.fn(), exists: vi.fn(), del: vi.fn() },
            logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
            sendToClient: vi.fn(),
            publish: vi.fn(),
            phoneWs,
        };
    });
vi.mock('bullmq', () => ({
    Queue: class {
        add = add;
    },
    Worker: class extends EventEmitter {
        constructor(_: string, job: () => Promise<unknown>) {
            super();
            register(job);
            worker(this);
        }
    },
}));
vi.mock('ioredis', () => ({
    Redis: class {
        constructor() {
            return redis;
        }
    },
}));
vi.mock('@/env', () => ({ env: { EMPTY_ROOM_TIMEOUT: 60 } }));
vi.mock('@/sentry', () => ({
    watchRedisClient: (client: unknown) => client,
    attachWorkerFailureCapture: vi.fn(),
    captureUnexpected: vi.fn(),
    withCronMonitor: (_: unknown, job: () => unknown) => job(),
}));
vi.mock('@/modules/stats/service-stats', () => ({
    recordRoomReleased: vi.fn(),
    recordOrphanedClientsRemoved: vi.fn(),
}));
vi.mock('@/server', () => ({
    closeRoom: close,
    wsConnections: new Map([
        ['online', { id: 'online', send: vi.fn() }],
        ['phone', phoneWs],
    ]),
    sendToClient,
}));
vi.mock('@/modules/room/room-broadcast', () => ({ publishToRoom: publish }));
vi.mock('@/utils/room-store', () => ({ scanRedisKeys: scan, loadRoom: load, mutateRoom: mutate }));
vi.mock('@/utils/logger', () => ({ createContextLogger: () => logger }));

const run = register.mock.calls[0][0];
const events = worker.mock.calls[0][0];
beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.restoreAllMocks());

it('notifies phones promoted when a guest remote host seat expires during cleanup', async () => {
    const now = 1_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const room: StoredRoom = {
        ...createTestRoom({
            id: 'guest-promote',
            clients: ['phone'],
            hostDeviceId: 'tv',
            participants: {
                tv: {
                    deviceId: 'tv',
                    displayName: 'TV',
                    role: 'member',
                    joinedAt: 0,
                    lastSeen: now,
                    connectionIds: [],
                    isTvConnection: true,
                    isAgent: false,
                },
                oldHost: {
                    deviceId: 'oldHost',
                    displayName: 'Old',
                    role: 'host',
                    joinedAt: 1,
                    lastSeen: 0,
                    connectionIds: [],
                    isTvConnection: false,
                    isAgent: false,
                },
                member: {
                    deviceId: 'member',
                    displayName: 'Member',
                    role: 'member',
                    joinedAt: 2,
                    lastSeen: now,
                    connectionIds: ['phone'],
                    isTvConnection: false,
                    isAgent: false,
                },
            },
        }),
        guestSession: {
            instanceId: 'inst',
            tvBootstrapAvailable: false,
            seats: {
                tv: { digest: 'tv' },
                oldHost: { digest: 'old', offlineUntil: now },
                member: { digest: 'mem' },
            },
        },
    };
    scan.mockResolvedValueOnce(['room:guest-promote']).mockResolvedValueOnce([]);
    load.mockResolvedValueOnce(room);
    mutate.mockImplementationOnce((_id: string, update: (r: StoredRoom) => void) => {
        update(room);
        return room;
    });

    expect(await run()).toEqual({ cleanedRoomsCount: 0, orphanedClientsCount: 0 });
    expect(room.participants.oldHost).toBeUndefined();
    expect(room.participants.member?.role).toBe('host');
    expect(publish).toHaveBeenCalledWith(
        'guest-promote',
        expect.objectContaining({ type: 'roomUpdate' }),
    );
    expect(sendToClient).toHaveBeenCalledWith(phoneWs, { type: 'youAreHost' });
});

it('prunes disconnected clients but releases only rooms past their empty grace period', async () => {
    const now = 1_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const room = (id: string, age: number, clients: string[]) =>
        createTestRoom({
            id,
            clients,
            lastActivity: now - age,
            emptySince: now - age,
            participants: {},
        });
    const active = room('active', 90_000, ['online', 'gone']);
    active.participants.singer = {
        deviceId: 'singer',
        displayName: 'Singer',
        role: 'member',
        joinedAt: now - 90_000,
        lastSeen: now - 90_000,
        connectionIds: ['online', 'gone'],
        isTvConnection: false,
        isAgent: false,
    };
    const boundary = room('boundary', 60_000, ['gone']);
    const expired = room('expired', 60_001, ['gone']);
    const rooms = new Map([active, boundary, expired].map((r) => [r.id, r]));
    scan.mockResolvedValueOnce([
        'room:missing',
        ...Array.from(rooms.keys(), (id) => `room:${id}`),
    ]).mockResolvedValueOnce([]);
    load.mockImplementation((id: string) => rooms.get(id));
    mutate.mockImplementation((id: string, update: (r: typeof active) => void) => {
        const live = rooms.get(id)!;
        update(live);
        return live;
    });
    close.mockImplementation((id: string, _: string, guard: (r: typeof active) => void) => {
        guard(rooms.get(id)!);
        rooms.delete(id);
    });

    expect(await run()).toEqual({ cleanedRoomsCount: 1, orphanedClientsCount: 0 });
    expect([...rooms.keys()]).toEqual(['active', 'boundary']);
    expect(active.clients).toEqual(['online']);
    expect(active.participants.singer?.connectionIds).toEqual(['online']);
    expect(active.emptySince).toBeUndefined();
    expect(boundary.clients).toEqual([]);
    expect(boundary.emptySince).toBe(now - 60_000);
    expect(recordRoomReleased).toHaveBeenCalledOnce();
});

it('deletes clients with a missing room or over 24 hours offline without a room', async () => {
    const now = 200_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const clients = new Map<string, Record<string, string>>([
        ['client:stale', { lastSeen: String(now - 86_400_001) }],
        ['client:boundary', { lastSeen: String(now - 86_400_000) }],
        ['client:missing', { roomId: 'missing', lastSeen: String(now) }],
        ['client:attached', { roomId: 'live', lastSeen: '1' }],
        ['client:no-last-seen', {}],
    ]);
    scan.mockResolvedValueOnce([]).mockResolvedValueOnce([...clients.keys()]);
    redis.hgetall.mockImplementation((key: string) => clients.get(key));
    redis.exists.mockImplementation((key: string) => Number(key === 'room:live'));
    redis.del.mockImplementation((key: string) => clients.delete(key));

    expect(await run()).toEqual({ cleanedRoomsCount: 0, orphanedClientsCount: 2 });
    expect([...clients.keys()]).toEqual([
        'client:boundary',
        'client:attached',
        'client:no-last-seen',
    ]);
    expect(recordOrphanedClientsRemoved).toHaveBeenCalledWith(2);
});

it('reports an unreadable room and still releases later rooms and orphaned clients', async () => {
    const now = 1_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const expired = createTestRoom({ id: '1234', lastActivity: now - 60_001 });
    const readError = new Error('Failed to parse room data');
    scan.mockResolvedValueOnce(['room:4321', 'room:1234']).mockResolvedValueOnce(['client:stale']);
    load.mockRejectedValueOnce(readError).mockResolvedValueOnce(expired);
    mutate.mockImplementationOnce((_id: string, update: (room: StoredRoom) => void) => {
        update(expired);
        return expired;
    });
    redis.hgetall.mockResolvedValueOnce({ roomId: '9876' });
    redis.exists.mockResolvedValueOnce(0);

    await expect(run()).resolves.toEqual({ cleanedRoomsCount: 1, orphanedClientsCount: 1 });
    expect(close).toHaveBeenCalledWith('1234', expect.any(String), expect.any(Function));
    expect(redis.del).toHaveBeenCalledWith('client:stale');
    expect(captureUnexpected).toHaveBeenCalledWith(readError, {
        tags: { area: 'queue', queue: 'room-cleanup', op: 'room' },
        extras: { roomKey: 'room:4321' },
    });
});

it.each([
    ['a returning socket', { clients: ['online'] }],
    ['a newer empty period', { emptySince: 999_999 }],
    [
        'a replacement guest session',
        {
            guestSession: { instanceId: 'replacement', tvBootstrapAvailable: true, seats: {} },
        },
    ],
] satisfies [string, Partial<StoredRoom>][])(
    'keeps an expired room if there is %s before close',
    async (_change, overrides) => {
        const now = 1_000_000;
        vi.spyOn(Date, 'now').mockReturnValue(now);
        const expired: StoredRoom = {
            ...createTestRoom({ lastActivity: now - 60_001, emptySince: now - 60_001 }),
            guestSession: { instanceId: 'original', tvBootstrapAvailable: true, seats: {} },
        };
        scan.mockResolvedValueOnce(['room:1234']).mockResolvedValueOnce([]);
        load.mockResolvedValueOnce(expired);
        mutate.mockResolvedValueOnce(expired);
        const remove = vi.fn();
        close.mockImplementationOnce(
            (_id: string, _reason: string, guard: (room: StoredRoom) => void) => {
                guard({ ...expired, ...overrides });
                remove();
            },
        );

        expect(await run()).toEqual({ cleanedRoomsCount: 0, orphanedClientsCount: 0 });
        expect(close).toHaveBeenCalledOnce();
        expect(remove).not.toHaveBeenCalled();
        expect(recordRoomReleased).not.toHaveBeenCalled();
        expect(captureUnexpected).not.toHaveBeenCalled();
    },
);

it('starts an empty period at the current time when there is no activity timestamp', async () => {
    const now = 1_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const room = createTestRoom({
        participants: {
            offline: {
                deviceId: 'offline',
                displayName: 'Offline guest',
                role: 'member',
                joinedAt: now - 400_000,
                lastSeen: now - 300_001,
                connectionIds: ['gone'],
                isTvConnection: false,
                isAgent: false,
            },
        },
    });
    scan.mockResolvedValueOnce(['room:1234']).mockResolvedValueOnce([]);
    load.mockResolvedValueOnce(room);
    mutate.mockImplementationOnce((_id: string, update: (room: StoredRoom) => void) => {
        update(room);
        return room;
    });

    expect(await run()).toEqual({ cleanedRoomsCount: 0, orphanedClientsCount: 0 });
    expect(room.emptySince).toBe(now);
    expect(room.participants).toEqual({});
    expect(close).not.toHaveBeenCalled();
});

it('reports an unexpected close failure without counting the room as released', async () => {
    const now = 1_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const expired = createTestRoom({ lastActivity: now - 60_001 });
    const failure = new Error('Redis transaction failed');
    scan.mockResolvedValueOnce(['room:1234']).mockResolvedValueOnce([]);
    load.mockResolvedValueOnce(expired);
    mutate.mockResolvedValueOnce(expired);
    close.mockRejectedValueOnce(failure);

    expect(await run()).toEqual({ cleanedRoomsCount: 0, orphanedClientsCount: 0 });
    expect(recordRoomReleased).not.toHaveBeenCalled();
    expect(captureUnexpected).toHaveBeenCalledWith(failure, {
        tags: { area: 'queue', queue: 'room-cleanup', op: 'room' },
        extras: { roomKey: 'room:1234' },
    });
});

it('schedules cleanup every ten minutes and propagates a queue registration failure', async () => {
    const failure = new Error('Queue unavailable');
    add.mockResolvedValueOnce(undefined).mockRejectedValueOnce(failure);

    await scheduleCleanupJobs();
    expect(add).toHaveBeenCalledWith('cleanup', {}, { repeat: { pattern: '*/10 * * * *' } });
    await expect(scheduleCleanupJobs()).rejects.toBe(failure);
});

it('logs worker completion and failures even when BullMQ could not provide a job', () => {
    const job = { id: 'cleanup-1', name: 'cleanup' };
    const failure = new Error('Redis connection lost');

    events.emit('completed', job);
    events.emit('failed', job, failure);
    events.emit('failed', undefined, failure);

    expect(logger.debug).toHaveBeenCalledWith('Job cleanup-1 (cleanup) has completed', {
        jobId: job.id,
    });
    expect(logger.error.mock.calls.map(([, fields]) => fields)).toEqual([
        { jobId: job.id, error: failure.message, stack: failure.stack },
        { jobId: undefined, error: failure.message, stack: failure.stack },
    ]);
});
