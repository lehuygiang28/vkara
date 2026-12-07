import type * as Sentry from '@sentry/nextjs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({
    init: vi.fn<typeof Sentry.init>(),
    setTag: vi.fn(),
    setAttributes: vi.fn(),
    captureRouterTransitionStart: vi.fn(),
    replayIntegration: vi.fn(),
    feedbackIntegration: vi.fn(),
}));

vi.mock('@sentry/nextjs', () => ({
    ...sentry,
    getGlobalScope: () => ({ setAttributes: sentry.setAttributes }),
}));

beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    for (const key of [
        'SENTRY_ENVIRONMENT',
        'NEXT_PUBLIC_SENTRY_ENVIRONMENT',
        'VERCEL_URL',
        'NEXT_PUBLIC_VERCEL_URL',
        'VERCEL_ENV',
        'NEXT_PUBLIC_VERCEL_ENV',
        'NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE',
        'SENTRY_TRACES_SAMPLE_RATE',
        'NEXT_PUBLIC_SENTRY_REPLAYS_SESSION_SAMPLE_RATE',
        'NEXT_PUBLIC_SENTRY_REPLAYS_ON_ERROR_SAMPLE_RATE',
        'NEXT_PUBLIC_APP_URL',
        'NEXT_PUBLIC_API_URL',
        'PUBLIC_APP_URL',
        'SENTRY_RELEASE',
        'NEXT_RUNTIME',
    ])
        vi.stubEnv(key, undefined);
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'https://fake@ingest.invalid/2');
    vi.stubEnv('NEXT_PUBLIC_SENTRY_ENABLED', undefined);
    vi.stubEnv('SENTRY_ENABLED', 'true');
});

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

it('tags production browser telemetry, masks replay content, and scrubs outgoing events', async () => {
    vi.stubGlobal('window', { location: { hostname: 'vkara.vercel.app' } });
    vi.stubEnv('SENTRY_RELEASE', ' test-release ');
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.invalid');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.invalid');

    const { onRouterTransitionStart } = await import('../src/instrumentation-client');
    expect(onRouterTransitionStart).toBe(sentry.captureRouterTransitionStart);
    expect(sentry.init).toHaveBeenCalledWith(
        expect.objectContaining({
            enabled: true,
            environment: 'production',
            release: 'test-release',
            tracesSampleRate: 0.1,
            replaysSessionSampleRate: 0.01,
            replaysOnErrorSampleRate: 1,
            ignoreErrors: expect.arrayContaining(['ResizeObserver loop limit exceeded']),
            denyUrls: expect.arrayContaining([expect.any(RegExp)]),
            tracePropagationTargets: [
                'localhost',
                expect.any(RegExp),
                'https://api.invalid',
                'https://app.invalid',
            ],
        }),
    );
    expect(sentry.replayIntegration).toHaveBeenCalledWith({
        maskAllText: true,
        blockAllMedia: true,
    });
    expect(sentry.feedbackIntegration).toHaveBeenCalledWith(
        expect.objectContaining({ autoInject: false, formTitle: 'Report a bug' }),
    );
    expect(sentry.setTag.mock.calls).toEqual([
        ['service', 'vkara-web'],
        ['runtime', 'browser'],
        ['deploy', 'local'],
    ]);
    expect(sentry.setAttributes).toHaveBeenCalledWith({
        'service.name': 'vkara-web',
        'deployment.environment': 'production',
    });

    const event = {
        type: undefined,
        message: 'Playback stalled',
        request: {
            headers: { Authorization: 'fake', 'User-Agent': 'Test player' },
            cookies: { session: 'fake', layout: 'wide' },
            data: { password: 'fake', action: 'play' },
        },
        extra: { rejoinToken: 'fake', attempts: 2 },
        contexts: { room: { private_key: 'fake', id: 'room-1' }, unavailable: undefined },
    };
    expect(sentry.init.mock.calls[0]?.[0]?.beforeSend?.(event, {})).toEqual({
        message: 'Playback stalled',
        request: {
            headers: { Authorization: '[Redacted]', 'User-Agent': 'Test player' },
            cookies: { session: '[Redacted]', layout: '[Redacted]' },
            data: { password: '[Redacted]', action: 'play' },
        },
        extra: { rejoinToken: '[Redacted]', attempts: 2 },
        contexts: { room: { private_key: '[Redacted]', id: 'room-1' }, unavailable: undefined },
    });
    const raw = { type: undefined, request: { data: 'opaque' } };
    const beforeSend = sentry.init.mock.calls[0]?.[0]?.beforeSend;
    expect(beforeSend?.(raw, {})).toEqual({
        type: undefined,
        request: { data: 'opaque' },
    });
    const noRequest = { type: undefined, message: 'No request' };
    expect(beforeSend?.(noRequest, {})).toEqual(noRequest);
});

it('lets public settings override server fallbacks without adding context when disabled', async () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_ENABLED', 'off');
    vi.stubEnv('NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE', '0');
    vi.stubEnv('SENTRY_TRACES_SAMPLE_RATE', '0.5');
    vi.stubEnv('NEXT_PUBLIC_SENTRY_REPLAYS_SESSION_SAMPLE_RATE', '0.2');
    vi.stubEnv('NEXT_PUBLIC_SENTRY_REPLAYS_ON_ERROR_SAMPLE_RATE', '0.3');
    await import('../src/instrumentation-client');
    expect(sentry.init).toHaveBeenCalledWith(
        expect.objectContaining({
            enabled: false,
            environment: 'development',
            tracesSampleRate: 0,
            replaysSessionSampleRate: 0.2,
            replaysOnErrorSampleRate: 0.3,
            tracePropagationTargets: ['localhost', expect.any(RegExp)],
        }),
    );
    expect(sentry.init.mock.calls[0]?.[0]).not.toHaveProperty('release');
    expect(sentry.setTag).not.toHaveBeenCalled();
    expect(sentry.setAttributes).not.toHaveBeenCalled();
});
