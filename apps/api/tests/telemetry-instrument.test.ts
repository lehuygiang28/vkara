import type * as Sentry from '@sentry/elysia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({
    init: vi.fn<typeof Sentry.init>(),
    setTag: vi.fn(),
    setAttributes: vi.fn(),
}));

vi.mock('@sentry/elysia', () => ({
    init: sentry.init,
    setTag: sentry.setTag,
    getGlobalScope: () => ({ setAttributes: sentry.setAttributes }),
    redisIntegration: () => ({ name: 'Redis' }),
}));
vi.mock('@sentry/bun', () => ({ bunRuntimeMetricsIntegration: () => ({ name: 'BunRuntime' }) }));

beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv('SENTRY_DSN', 'https://fake@ingest.invalid/1');
    vi.stubEnv('SENTRY_ENABLED', 'true');
    vi.stubEnv('SENTRY_ENVIRONMENT', 'production');
    vi.stubEnv('SENTRY_RELEASE', 'test-release');
    vi.stubEnv('SENTRY_TRACES_SAMPLE_RATE', undefined);
    vi.stubEnv('VERCEL_ENV', undefined);
});

afterEach(() => vi.unstubAllEnvs());

it('sets production service context and drops noisy logs and origin rejections', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    await import('../src/instrument');
    expect(sentry.init).toHaveBeenCalledWith(
        expect.objectContaining({
            enabled: true,
            environment: 'production',
            release: 'test-release',
            tracesSampleRate: 0.1,
            integrations: [{ name: 'BunRuntime' }, { name: 'Redis' }],
            enableLogs: true,
        }),
    );
    expect(sentry.setAttributes).toHaveBeenCalledWith({
        'service.name': 'vkara-api',
        'service.component': 'api',
        'deployment.environment': 'production',
    });
    expect(sentry.setTag.mock.calls).toEqual([
        ['service', 'vkara-api'],
        ['deploy', 'vercel'],
    ]);

    const options = sentry.init.mock.calls[0]?.[0];
    expect(options?.beforeSendLog?.({ level: 'debug', message: 'debug' })).toBeNull();
    expect(options?.beforeSendLog?.({ level: 'trace', message: 'trace' })).toBeNull();
    const log = {
        level: 'warn',
        message: 'Playback lag',
        attributes: { Authorization: 'fake', room: 'room-1', attempts: 2 },
    } satisfies Parameters<NonNullable<NonNullable<typeof options>['beforeSendLog']>>[0];
    expect(options?.beforeSendLog?.(log)).toEqual({
        level: 'warn',
        message: 'Playback lag',
        attributes: { Authorization: '[Redacted]', room: 'room-1', attempts: 2 },
    });
    expect(
        options?.beforeSend?.(
            {
                type: undefined,
                exception: { values: [{ value: 'Forbidden: origin not allowed' }] },
            },
            {},
        ),
    ).toBeNull();
    expect(
        options?.beforeSend?.({ type: undefined, message: 'Forbidden: origin not allowed' }, {}),
    ).toBeNull();
    const unexpected = {
        type: undefined,
        exception: { values: [{ value: 'Redis disconnected' }] },
    };
    expect(options?.beforeSend?.(unexpected, {})).toBe(unexpected);
    expect(options?.beforeSend?.({ type: undefined }, {})).toEqual({ type: undefined });
});

it('keeps debug logs locally and still scrubs their attributes', async () => {
    vi.stubEnv('SENTRY_ENVIRONMENT', 'development');
    await import('../src/instrument');
    expect(sentry.setTag).toHaveBeenCalledWith('deploy', 'local');
    const beforeSendLog = sentry.init.mock.calls[0]?.[0]?.beforeSendLog;
    expect(beforeSendLog?.({ level: 'debug', message: 'Connected' })).toEqual({
        level: 'debug',
        message: 'Connected',
    });
    expect(
        beforeSendLog?.({ level: 'debug', message: 'Connected', attributes: { api_key: 'fake' } }),
    ).toMatchObject({
        attributes: { api_key: '[Redacted]' },
    });
});

it('does not add service context when Sentry is disabled', async () => {
    vi.stubEnv('SENTRY_ENABLED', 'off');
    await import('../src/instrument');
    expect(sentry.init).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
    expect(sentry.setTag).not.toHaveBeenCalled();
    expect(sentry.setAttributes).not.toHaveBeenCalled();
});
