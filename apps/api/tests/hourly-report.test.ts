import { expect, it, vi } from 'vitest';
import { scheduleHourlyReportJob } from '@/queues/hourly-report';
import { recordSearchRequest } from '@/modules/stats/service-stats';

const fake = vi.hoisted(() => ({
    jobs: new Map<string, () => Promise<void>>(),
    add: vi.fn(), info: vi.fn(), gauge: vi.fn(), count: vi.fn(),
    rooms: new Map([
        ['room:active', JSON.stringify({ clients: ['online', 'offline'] })],
        ['room:idle', JSON.stringify({ clients: ['offline'] })],
        ['room:broken', '{'],
    ]),
}));
vi.mock('bullmq', () => ({
    Worker: class {
        constructor(name: string, process: () => Promise<void>) { fake.jobs.set(name, process); }
        on() {}
    },
    Queue: class { add = fake.add; },
}));
vi.mock('ioredis', () => ({ Redis: class { get(key: string) { return fake.rooms.get(key); } } }));
vi.mock('@/server', () => ({ wsConnections: new Set(['online']) }));
vi.mock('@/utils/room-store', () => ({
    scanRedisKeys: (pattern: string) => pattern === 'room:*' ? [...fake.rooms.keys(), 'room:expired'] : ['client:online', 'client:offline'],
}));
vi.mock('@/utils/logger', () => ({ createContextLogger: () => ({ info: fake.info, error: vi.fn() }) }));
vi.mock('@/env', () => ({ env: { SERVICE_REPORT_CRON: '15 * * * *', REDIS_PORT: 6379 } }));
vi.mock('@/sentry', () => ({ attachWorkerFailureCapture: vi.fn(), watchRedisClient: (client: unknown) => client,
    withCronMonitor: (_options: unknown, run: () => Promise<void>) => run(),
}));
vi.mock('@sentry/elysia', () => ({ isInitialized: () => true, isEnabled: () => true, metrics: { gauge: fake.gauge, count: fake.count } }));

it('reports connected rooms separately from scanned keys and resets only the hourly counts', async () => {
    recordSearchRequest('karaoke', false);
    recordSearchRequest('karaoke', true);
    const run = fake.jobs.get('service-hourly-report');
    if (!run) throw new Error('Report worker not registered');
    await run();
    expect(fake.info).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({
        rooms: { active: 1, total: 4 }, clients: { connected: 1, records: 2 },
        topSearches: [{ query: 'karaoke', count: 1 }],
    }));
    expect(fake.count).toHaveBeenCalledWith('vkara.youtube.search_requests', 2);
    await run();
    expect(fake.count).toHaveBeenCalledWith('vkara.youtube.search_requests', 0);
    expect(fake.info).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ topSearches: [], latestSearches: [] }));
});

it('schedules the configured cron and surfaces enqueue failures', async () => {
    await scheduleHourlyReportJob();
    expect(fake.add).toHaveBeenCalledWith('hourly-report', {}, { repeat: { pattern: '15 * * * *' } });
    fake.add.mockRejectedValueOnce(new Error('queue unavailable'));
    await expect(scheduleHourlyReportJob()).rejects.toThrow('queue unavailable');
});
