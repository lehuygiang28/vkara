import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runCli } from './helpers/cli';

const sut = vi.hoisted(() => ({
    init: vi.fn(),
    captureException: vi.fn<() => string | undefined>(),
    flush: vi.fn<() => Promise<boolean>>(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    rootInfo: vi.fn(),
}));

vi.mock('../../apps/api/node_modules/@sentry/elysia', () => ({
    ...sut,
    logger: { info: sut.info },
}));
vi.mock('../../apps/web/node_modules/@sentry/nextjs', () => sut);
vi.mock('../../apps/api/src/instrument', () => ({}));
vi.mock('../../apps/api/src/utils/logger', () => ({
    logger: { info: sut.rootInfo },
    createContextLogger: () => ({ info: sut.info, warn: sut.warn, error: sut.error }),
}));

const api = () => import('../../apps/api/scripts/verify-sentry');
const web = () => import('../../apps/web/scripts/verify-sentry.mjs');
const winston = () => import('../../apps/api/scripts/verify-winston-sentry');

function verify(path: string, load: () => Promise<unknown>) {
    const entry = new URL(`../../apps/${path}`, import.meta.url);
    return runCli(entry, fileURLToPath(entry), load);
}

beforeEach(() => {
    vi.clearAllMocks();
    sut.captureException.mockReset().mockReturnValue('fixture-event');
    sut.flush.mockReset().mockResolvedValue(true);
    for (const name of ['SENTRY_DSN', 'NEXT_PUBLIC_SENTRY_DSN', 'SENTRY_ENVIRONMENT']) {
        vi.stubEnv(name, undefined);
    }
});

afterEach(() => vi.unstubAllEnvs());

it.for([
    { path: 'api/scripts/verify-sentry.ts', load: api, required: 'SENTRY_DSN is required' },
    {
        path: 'web/scripts/verify-sentry.mjs',
        load: web,
        required: 'SENTRY_DSN or NEXT_PUBLIC_SENTRY_DSN is required',
    },
])('fails closed when running $path without a DSN', async ({ path, load, required }) => {
    expect(await verify(path, load)).toEqual({ status: 1, stderr: required, stdout: '' });
    expect(sut.init).not.toHaveBeenCalled();
    expect(sut.captureException).not.toHaveBeenCalled();
    expect(sut.flush).not.toHaveBeenCalled();
});

it.for([
    {
        app: 'api',
        path: 'api/scripts/verify-sentry.ts',
        load: api,
        dsnKey: 'SENTRY_DSN',
        environment: undefined,
        event: 'fixture-event',
    },
    {
        app: 'web',
        path: 'web/scripts/verify-sentry.mjs',
        load: web,
        dsnKey: 'SENTRY_DSN',
        environment: 'preview',
        event: 'fixture-event',
    },
    {
        app: 'web',
        path: 'web/scripts/verify-sentry.mjs',
        load: web,
        dsnKey: 'NEXT_PUBLIC_SENTRY_DSN',
        environment: undefined,
        event: undefined,
    },
])(
    'reports an event from $path using $dsnKey',
    async ({ app, path, load, dsnKey, environment, event }) => {
        const dsn = 'https://test@sentry.invalid/1';
        vi.stubEnv(dsnKey, dsn);
        vi.stubEnv('SENTRY_ENVIRONMENT', environment);
        sut.captureException.mockReturnValue(event);
        expect(await verify(path, load)).toEqual({
            status: 0,
            stdout: `Sent verify event: ${event ?? '(no id)'}`,
            stderr: '',
        });
        expect(sut.init).toHaveBeenCalledExactlyOnceWith({
            dsn,
            environment: environment ?? 'development',
            tracesSampleRate: 1,
            enableLogs: true,
        });
        expect(sut.captureException).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                message: expect.stringContaining(`vkara-${app}`),
            }),
        );
        expect(sut.flush).toHaveBeenCalledExactlyOnceWith(5_000);
        if (app === 'api') {
            expect(sut.info).toHaveBeenCalledExactlyOnceWith('vkara-api sentry verify log', {
                eventId: event,
            });
        }
    },
);

it('exercises each Winston level and flushes before reporting completion', async () => {
    const flushing = Promise.withResolvers<void>();
    const release = Promise.withResolvers<boolean>();
    sut.flush.mockImplementation(() => {
        flushing.resolve();
        return release.promise;
    });
    const path = 'api/scripts/verify-winston-sentry.ts';
    const run = verify(path, winston);
    await Promise.race([flushing.promise, run]);
    try {
        const meta = { verify: true, path: 'winston' };
        expect(sut.info).toHaveBeenCalledWith(expect.stringContaining('verify info'), meta);
        expect(sut.warn).toHaveBeenCalledWith(expect.stringContaining('verify warn'), meta);
        expect(sut.error).toHaveBeenCalledWith(expect.stringContaining('verify error'), {
            ...meta,
            error: expect.any(Error),
            redis_password: 'should-not-leak',
        });
        expect(sut.rootInfo).toHaveBeenCalledWith(expect.stringContaining('root logger'), {
            verify: true,
        });
        expect(sut.flush).toHaveBeenCalledExactlyOnceWith(5_000);
        expect(console.log).not.toHaveBeenCalled();
    } finally {
        release.resolve(true);
        await run;
    }
    expect(await run).toEqual({ status: 0, stderr: '', stdout: expect.stringContaining('logs') });
});
