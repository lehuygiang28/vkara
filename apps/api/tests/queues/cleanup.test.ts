import { afterEach, expect, it, vi } from 'vitest';

const { register, scan, load, mutate, close, redis } = vi.hoisted(() => ({
    register: vi.fn<(job: () => Promise<unknown>) => void>(),
    scan: vi.fn(),
    load: vi.fn(),
    mutate: vi.fn(),
    close: vi.fn(),
    redis: { hgetall: vi.fn(), exists: vi.fn(), del: vi.fn() },
}));
vi.mock('bullmq', () => ({
    Queue: class {},
    Worker: class {
        constructor(_: string, job: () => Promise<unknown>) {
            register(job);
        }
        on() {}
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
vi.mock('@/server', () => ({ closeRoom: close, wsConnections: new Set(['online']) }));
vi.mock('@/utils/room-store', () => ({ scanRedisKeys: scan, loadRoom: load, mutateRoom: mutate }));
import '@/queues/cleanup';

const run = register.mock.calls[0][0];
afterEach(() => vi.restoreAllMocks());

it('prunes disconnected clients but releases only rooms past their empty grace period', async () => {
    const now = 1_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const room = (id: string, age: number, clients: string[]) => ({
        id,
        clients,
        lastActivity: now - age,
        emptySince: now - age,
        participants: {},
    });
    const active = room('active', 90_000, ['online', 'gone']);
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
    expect(active.emptySince).toBeUndefined();
    expect(boundary.clients).toEqual([]);
    expect(boundary.emptySince).toBe(now - 60_000);
});

it('deletes clients with a missing room or over 24 hours offline without a room', async () => {
    const now = 200_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const clients = new Map<string, Record<string, string>>([
        ['client:stale', { lastSeen: String(now - 86_400_001) }],
        ['client:boundary', { lastSeen: String(now - 86_400_000) }],
        ['client:missing', { roomId: 'missing', lastSeen: String(now) }],
        ['client:attached', { roomId: 'live', lastSeen: '1' }],
    ]);
    scan.mockResolvedValueOnce([]).mockResolvedValueOnce([...clients.keys()]);
    redis.hgetall.mockImplementation((key: string) => clients.get(key));
    redis.exists.mockImplementation((key: string) => Number(key === 'room:live'));
    redis.del.mockImplementation((key: string) => clients.delete(key));

    expect(await run()).toEqual({ cleanedRoomsCount: 0, orphanedClientsCount: 2 });
    expect([...clients.keys()]).toEqual(['client:boundary', 'client:attached']);
});
