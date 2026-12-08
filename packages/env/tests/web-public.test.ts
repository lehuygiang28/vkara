import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { webPublicEnv } from '../src/web-public';

beforeEach(() => {
    for (const name of [
        'CI',
        'BUN_TESTING',
        'npm_lifecycle_event',
        'NEXT_PUBLIC_APP_URL',
        'NEXT_PUBLIC_SENTRY_DSN',
        'NEXT_PUBLIC_SENTRY_ENVIRONMENT',
    ]) {
        vi.stubEnv(name, undefined);
    }
});

afterEach(() => vi.unstubAllEnvs());

it('keeps absolute hosted and relative all-in-one endpoints, omitting blank overrides', () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', '/api/vkara');
    vi.stubEnv('NEXT_PUBLIC_WS_URL', 'wss://tv.invalid/ws');
    vi.stubEnv('NEXT_PUBLIC_TIKTOK_API_URL', '');
    expect(webPublicEnv()).toMatchObject({
        NEXT_PUBLIC_API_URL: '/api/vkara',
        NEXT_PUBLIC_WS_URL: 'wss://tv.invalid/ws',
    });
    expect(webPublicEnv().NEXT_PUBLIC_TIKTOK_API_URL).toBeUndefined();
});

it('reports the endpoint diagnostic for a relative path without its leading slash', () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'api/vkara');
    vi.stubEnv('NEXT_PUBLIC_WS_URL', undefined);
    vi.stubEnv('NEXT_PUBLIC_TIKTOK_API_URL', undefined);
    using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => webPublicEnv()).toThrow('Invalid environment variables');
    expect(diagnostic).toHaveBeenCalledWith(
        expect.stringContaining('Invalid environment variables'),
        expect.arrayContaining([expect.objectContaining({ path: ['NEXT_PUBLIC_API_URL'] })]),
    );
});
