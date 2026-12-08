import { EventEmitter } from 'node:events';
import { Worker } from 'bullmq';
import Redis from 'ioredis';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { attachWorkerFailureCapture, watchRedisClient, withCronMonitor } from '../src/sentry/jobs';

const sentry = vi.hoisted(() => ({
    isInitialized: vi.fn(),
    isEnabled: vi.fn(),
    withMonitor: vi.fn<(slug: string, work: () => unknown, config: object) => unknown>(
        (_slug, work) => work(),
    ),
    captureUnexpected: vi.fn(),
    logError: vi.fn(),
}));

vi.mock('@sentry/elysia', () => sentry);
vi.mock('../src/sentry/capture', () => ({ captureUnexpected: sentry.captureUnexpected }));
vi.mock('@/utils/logger', () => ({ createContextLogger: () => ({ error: sentry.logError }) }));

beforeEach(() => {
    vi.clearAllMocks();
    sentry.isInitialized.mockReturnValue(true);
    sentry.isEnabled.mockReturnValue(true);
    vi.stubEnv('SENTRY_CRON_MONITORS', 'room-cleanup');
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

it.each([
    { initialized: false, enabled: true, slug: 'room-cleanup' },
    { initialized: true, enabled: false, slug: 'room-cleanup' },
    { initialized: true, enabled: true, slug: 'cache-cleanup' },
])(
    'runs $slug without check-ins when not opted in ($initialized/$enabled)',
    async ({ initialized, enabled, slug }) => {
        sentry.isInitialized.mockReturnValue(initialized);
        sentry.isEnabled.mockReturnValue(enabled);
        const work = vi.fn().mockResolvedValue('done');
        await expect(withCronMonitor({ slug, crontab: '*/5 * * * *' }, work)).resolves.toBe('done');
        expect(work).toHaveBeenCalledOnce();
        expect(sentry.withMonitor).not.toHaveBeenCalled();
    },
);

it('sends default and explicit check-in settings and preserves failures', async () => {
    const config = { slug: 'room-cleanup', crontab: '*/5 * * * *' };
    const work = async () => 'done';
    const error = new Error('cleanup failed');
    const fail = async () => {
        throw error;
    };
    await expect(withCronMonitor(config, work)).resolves.toBe('done');
    await expect(
        withCronMonitor(
            {
                ...config,
                checkinMarginMinutes: 2,
                maxRuntimeMinutes: 3,
                timezone: 'Asia/Ho_Chi_Minh',
            },
            fail,
        ),
    ).rejects.toBe(error);
    const schedule = {
        schedule: { type: 'crontab', value: config.crontab },
        failureIssueThreshold: 1,
        recoveryThreshold: 1,
    };
    expect(sentry.withMonitor.mock.calls).toEqual([
        [config.slug, work, { ...schedule, checkinMargin: 5, maxRuntime: 15, timezone: 'UTC' }],
        [
            config.slug,
            fail,
            { ...schedule, checkinMargin: 2, maxRuntime: 3, timezone: 'Asia/Ho_Chi_Minh' },
        ],
    ]);
});

it('logs all Redis errors but rate-limits issues separately per client', ({ onTestFinished }) => {
    const primary = new Redis({ lazyConnect: true });
    const cache = new Redis({ lazyConnect: true });
    onTestFinished(() => {
        primary.disconnect();
        cache.disconnect();
    });
    const now = vi.spyOn(Date, 'now').mockReturnValue(100_000);
    const error = new Error('connection closed');
    expect(watchRedisClient(primary, 'primary')).toBe(primary);
    watchRedisClient(primary, 'duplicate');
    watchRedisClient(cache, 'cache');
    primary.emit('error', error);
    now.mockReturnValue(159_999);
    primary.emit('error', error);
    cache.emit('error', error);
    now.mockReturnValue(160_000);
    primary.emit('error', error);

    expect(sentry.logError.mock.calls).toEqual(
        ['primary', 'primary', 'cache', 'primary'].map((name) => [
            'Redis client error',
            { error, redis_client: name },
        ]),
    );
    expect(sentry.captureUnexpected.mock.calls).toEqual(
        ['primary', 'cache', 'primary'].map((name) => [
            error,
            { tags: { area: 'redis', redis_client: name } },
        ]),
    );
});

it('reports queue failures with available job context even when the job is missing', () => {
    // Exercise Worker event dispatch without constructing its Redis connections.
    const worker: Worker = Object.create(Worker.prototype);
    const error = new Error('worker failed');
    attachWorkerFailureCapture(worker, { queue: 'cleanup' });
    EventEmitter.prototype.emit.call(worker, 'failed', undefined, error);
    worker.removeAllListeners();
    attachWorkerFailureCapture(worker, { queue: 'cleanup', area: 'rooms' });
    EventEmitter.prototype.emit.call(
        worker,
        'failed',
        { name: 'expire', id: 'job-1', attemptsMade: 3 },
        error,
    );
    expect(sentry.captureUnexpected.mock.calls).toEqual([
        [
            error,
            {
                tags: { area: 'queue', queue: 'cleanup' },
                extras: { jobId: undefined, attemptsMade: undefined },
            },
        ],
        [
            error,
            {
                tags: { area: 'rooms', queue: 'cleanup', job_name: 'expire' },
                extras: { jobId: 'job-1', attemptsMade: 3 },
            },
        ],
    ]);
});
