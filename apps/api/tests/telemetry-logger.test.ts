import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import winston from 'winston';
import Transport from 'winston-transport';

const { env, forward, initialized, createSentryTransport, local } = vi.hoisted(() => ({
    env: {
        NODE_ENV: 'development',
        LOG_LEVEL: 'debug',
        LOG_TO_FILES: 'false',
        SENTRY_DSN: 'https://fake@ingest.invalid/1',
        SENTRY_ENABLED: 'true',
        ERROR_LOG_PATH: '',
        COMBINED_LOG_PATH: '',
    },
    forward: vi.fn(),
    initialized: vi.fn(),
    createSentryTransport: vi.fn(),
    local: vi.fn(),
}));

vi.mock('@/env', () => ({ env }));
vi.mock('@sentry/elysia', () => ({
    isInitialized: initialized,
    createSentryWinstonTransport: createSentryTransport,
}));

beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    env.NODE_ENV = 'development';
    env.SENTRY_ENABLED = 'true';
    env.LOG_TO_FILES = 'false';
    env.ERROR_LOG_PATH = '';
    env.COMBINED_LOG_PATH = '';
    vi.stubEnv('SENTRY_ENVIRONMENT', 'development');
    initialized.mockReturnValue(true);
    vi.spyOn(winston.transports.Console.prototype, 'log').mockImplementation((info, done) => {
        if (
            typeof info !== 'object' ||
            info === null ||
            !('message' in info) ||
            typeof done !== 'function'
        ) {
            throw new Error('Expected a Winston log record and completion callback');
        }
        local({ ...info, message: String(info.message).trimStart() });
        done();
    });
    createSentryTransport.mockImplementation(
        (Base: typeof Transport, { levels }: { levels: string[] }) =>
            class extends Base {
                log(info: { level: string }, done: () => void) {
                    if (levels.includes(info.level)) forward(info);
                    done();
                }
            },
    );
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

it('ships searchable context and primitive-safe metadata while leaving local logs intact', async () => {
    const { logger, roomLogger } = await import('../src/utils/logger');
    const error = new TypeError('upstream closed');
    const circular: { self?: object } = {};
    circular.self = circular;
    roomLogger.error('Recovery failed', {
        error,
        room: { id: 'r1' },
        circular,
        empty: null,
        missing: undefined,
        attempts: 2,
        recovered: false,
    });
    roomLogger.warn('Retry scheduled', { error: { code: 'RETRY' } });
    roomLogger.info('Retry started', { error: 429 });
    roomLogger.debug('Retry details');
    logger.info('Unscoped log');
    const finish = once(logger, 'finish');
    logger.end();
    await finish;

    expect(forward.mock.calls.map(([info]) => info)).toEqual([
        expect.objectContaining({
            message: 'Recovery failed',
            context: 'Room',
            service: 'vkara-api',
            error_name: 'TypeError',
            error_message: 'upstream closed',
            error_stack: error.stack,
            room: '{"id":"r1"}',
            circular: '[unserializable]',
            attempts: 2,
            recovered: false,
        }),
        expect.objectContaining({ message: 'Retry scheduled', error: '{"code":"RETRY"}' }),
        expect.objectContaining({ message: 'Retry started', error: 429 }),
        expect.objectContaining({ message: 'Unscoped log' }),
    ]);
    for (const key of ['error', 'empty', 'missing'])
        expect(forward.mock.calls[0]?.[0]).not.toHaveProperty(key);
    expect(local).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Recovery failed', error, room: { id: 'r1' } }),
    );
    expect(local).toHaveBeenCalledWith(expect.objectContaining({ message: 'Retry details' }));
});

it('forwards warnings and errors without stacks in production', async () => {
    env.NODE_ENV = 'production';
    vi.stubEnv('SENTRY_ENVIRONMENT', 'production');
    const { logger, wsLogger } = await import('../src/utils/logger');
    wsLogger.info('Socket opened');
    wsLogger.warn('Socket failed', { error: new Error('connection closed') });
    const finish = once(logger, 'finish');
    logger.end();
    await finish;

    expect(forward).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
            context: 'WebSocket',
            level: 'warn',
            error_message: 'connection closed',
        }),
    );
    expect(forward.mock.calls[0]?.[0]).not.toHaveProperty('error_stack');
    expect(local).toHaveBeenCalledWith(expect.objectContaining({ message: 'Socket opened' }));
});

it.each([
    { enabled: 'off', ready: true },
    { enabled: 'true', ready: false },
])(
    'keeps logging locally without a Sentry bridge ($enabled/$ready)',
    async ({ enabled, ready }) => {
        env.SENTRY_ENABLED = enabled;
        initialized.mockReturnValue(ready);
        const { logger, cleanupLogger } = await import('../src/utils/logger');
        cleanupLogger.error('Cleanup failed');
        const finish = once(logger, 'finish');
        logger.end();
        await finish;

        expect(local).toHaveBeenCalledWith(
            expect.objectContaining({ context: 'Cleanup', message: 'Cleanup failed' }),
        );
        expect(createSentryTransport).not.toHaveBeenCalled();
        expect(forward).not.toHaveBeenCalled();
    },
);

it('writes structured combined logs when file logging is enabled', async ({ onTestFinished }) => {
    const directory = await mkdtemp(join(tmpdir(), 'vkara-telemetry-logger-'));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    env.LOG_TO_FILES = 'true';
    env.COMBINED_LOG_PATH = join(directory, 'combined.log');
    env.SENTRY_ENABLED = 'off';
    const { logger, redisLogger } = await import('../src/utils/logger');
    redisLogger.warn('Redis retry', { attempt: 2 });
    const finish = once(logger, 'finish');
    logger.end();
    await finish;

    const line = await readFile(env.COMBINED_LOG_PATH, 'utf8');
    expect(JSON.parse(line)).toMatchObject({
        context: 'Redis',
        level: 'warn',
        message: 'Redis retry',
        service: 'vkara-api',
        attempt: 2,
    });
});
