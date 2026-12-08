import { afterEach, describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({
    setTag: vi.fn(),
    setAttributes: vi.fn(),
}));

vi.mock('@sentry/nextjs', () => ({
    setTag: (...args: unknown[]) => sentry.setTag(...args),
    getGlobalScope: () => ({ setAttributes: sentry.setAttributes }),
}));

import { applyWebSentryScopeTags, resolveWebSentryRelease } from '@/lib/sentry/scope';

describe('web sentry scope', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        sentry.setTag.mockClear();
        sentry.setAttributes.mockClear();
        delete process.env.NEXT_RUNTIME;
        delete process.env.VERCEL_ENV;
        delete process.env.NEXT_PUBLIC_VERCEL_ENV;
        delete process.env.SENTRY_RELEASE;
    });

    it('tags browser runtime and local deploy by default', () => {
        vi.stubGlobal('window', {});
        applyWebSentryScopeTags('test');

        expect(sentry.setTag).toHaveBeenCalledWith('service', 'vkara-web');
        expect(sentry.setTag).toHaveBeenCalledWith('runtime', 'browser');
        expect(sentry.setTag).toHaveBeenCalledWith('deploy', 'local');
        expect(sentry.setAttributes).toHaveBeenCalledWith({
            'service.name': 'vkara-web',
            'deployment.environment': 'test',
        });
    });

    it('detects node and edge runtimes on the server', () => {
        vi.stubGlobal('window', undefined);
        vi.stubEnv('NEXT_RUNTIME', 'nodejs');
        applyWebSentryScopeTags('production');
        expect(sentry.setTag).toHaveBeenCalledWith('runtime', 'nodejs');

        sentry.setTag.mockClear();
        vi.stubEnv('NEXT_RUNTIME', 'edge');
        applyWebSentryScopeTags('production');
        expect(sentry.setTag).toHaveBeenCalledWith('runtime', 'edge');
    });

    it('falls back to unknown runtime and public vercel env', () => {
        vi.stubGlobal('window', undefined);
        delete process.env.NEXT_RUNTIME;
        applyWebSentryScopeTags('staging');
        expect(sentry.setTag).toHaveBeenCalledWith('runtime', 'unknown');

        sentry.setTag.mockClear();
        vi.stubEnv('VERCEL_ENV', '');
        vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'production');
        applyWebSentryScopeTags('production');
        expect(sentry.setTag).toHaveBeenCalledWith('deploy', 'vercel');
    });

    it('marks vercel deploys and resolves explicit release', () => {
        vi.stubGlobal('window', undefined);
        vi.stubEnv('VERCEL_ENV', 'preview');
        applyWebSentryScopeTags('preview');
        expect(sentry.setTag).toHaveBeenCalledWith('deploy', 'vercel');

        process.env.SENTRY_RELEASE = ' vkara@1.2.3 ';
        expect(resolveWebSentryRelease()).toBe('vkara@1.2.3');
        delete process.env.SENTRY_RELEASE;
        expect(resolveWebSentryRelease()).toBeUndefined();
    });
});