import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';
import { unstable_getResponseFromNextConfig } from 'next/experimental/testing/server';
import { afterEach, expect, it, vi } from 'vitest';

async function loadConfig(origins: string | undefined): Promise<NextConfig> {
    vi.resetModules();
    vi.stubEnv('ALLOWED_DEV_ORIGINS', origins);
    vi.stubEnv('ANALYZE', 'false');
    vi.stubEnv('VERCEL_ENV', undefined);
    const { default: config } = await import('../../next.config');
    return typeof config === 'function'
        ? config(PHASE_DEVELOPMENT_SERVER, { defaultConfig: {} })
        : config;
}

afterEach(() => vi.unstubAllEnvs());

it.each([
    { origins: undefined, allowed: ['vkara-local.giang.io.vn'] },
    { origins: ' , ', allowed: ['vkara-local.giang.io.vn'] },
    { origins: ' tunnel.example, , tv.lan ', allowed: ['tunnel.example', 'tv.lan'] },
])('sets the development origin allowlist for $origins', async ({ origins, allowed }) => {
    const config = await loadConfig(origins);
    expect(config.allowedDevOrigins).toEqual(allowed);
    expect(config.output).toBe('standalone');
});

it('marks only TV documents as non-cacheable while advertising llms.txt', async () => {
    const config = await loadConfig(undefined);
    for (const route of ['/tv', '/en/tv', '/vi/tv', '/en', '/_next/static/chunks/app.js']) {
        const response = await unstable_getResponseFromNextConfig({
            url: `https://vkara.example${route}`,
            nextConfig: config,
        });
        expect(response.headers.get('link')).toBe('</llms.txt>; rel="describedby"');
        expect(response.headers.get('cache-control')).toBe(
            route.endsWith('/tv') ? 'no-store, must-revalidate' : null,
        );
    }
});

it.each(['/apple-touch-icon.png', '/apple-touch-icon-precomposed.png'])(
    'temporarily redirects %s to the shared touch icon',
    async (route) => {
        const response = await unstable_getResponseFromNextConfig({
            url: `https://vkara.example${route}`,
            nextConfig: await loadConfig(undefined),
        });
        expect(response.status).toBe(307);
        expect(response.headers.get('location')).toBe(
            'https://vkara.example/icons/apple-touch-icon.png',
        );
    },
);
