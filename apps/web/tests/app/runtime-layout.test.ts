import React, { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import RootLayout, { generateMetadata } from '@/app/[locale]/layout';

const state = vi.hoisted(() => ({ locale: '', analyticsId: '' }));
function passthrough({ children }: { children: ReactNode }) {
    return children;
}

vi.mock('@/env', () => ({
    env: {
        get NEXT_PUBLIC_GOOGLE_ANALYTICS_ID() {
            return state.analyticsId;
        },
    },
}));
// Replace Next's request-scoped locale adapter, but use the real translation catalogs.
vi.mock('@/locales/server', async () => {
    const catalogs = {
        en: (await import('@/locales/en')).default,
        vi: (await import('@/locales/vi')).default,
    };
    return {
        setStaticParamsLocale: (locale: string) => {
            state.locale = locale;
        },
        getI18n: async () => {
            const catalog = state.locale === 'en' ? catalogs.en : catalogs.vi;
            return (key: keyof typeof catalogs.vi & keyof typeof catalogs.en) => catalog[key];
        },
    };
});
vi.mock('next/font/google', () => ({
    Geist: () => ({ variable: 'geist' }),
    Geist_Mono: () => ({ variable: 'geist-mono' }),
}));
vi.mock('next/script', () => ({
    default: ({ src, strategy }: { src: string; strategy: string }) =>
        h('script', { src, 'data-next-strategy': strategy }),
}));
vi.mock('@next/third-parties/google', () => ({
    GoogleAnalytics: ({ gaId }: { gaId: string }) => h('span', { 'data-ga-id': gaId }),
}));
vi.mock('@vercel/analytics/react', () => ({ Analytics: () => null }));
vi.mock('@/components/analytics/cloudflare-web-analytics', () => ({
    CloudflareWebAnalytics: () => null,
}));
vi.mock('@/providers/theme-provider', () => ({ ThemeProvider: passthrough }));
vi.mock('@/providers/websocket-provider', () => ({ WebSocketProvider: passthrough }));
vi.mock('@/providers/i18n-provider', () => ({
    I18nProvider: ({ locale, children }: { locale: string; children: ReactNode }) =>
        h('div', { 'data-provider-locale': locale }, children),
}));
vi.mock('@/components/action-feedback', () => ({ ActionFeedbackHost: () => null }));
vi.mock('@/components/ui/toaster', () => ({ Toaster: () => null }));
vi.mock('@/components/experiments-provider-reconciliation', () => ({
    ExperimentsProviderReconciliation: () => null,
}));
vi.mock('@/components/service-worker-cleanup', () => ({ ServiceWorkerCleanup: () => null }));
vi.mock('@/components/sentry/sentry-context-sync', () => ({ SentryContextSync: () => null }));
vi.mock('@/components/sentry/app-error-boundary', () => ({ AppErrorBoundary: passthrough }));

beforeEach(() => {
    vi.stubGlobal('React', React);
    state.locale = '';
    state.analyticsId = '';
});
afterEach(() => vi.unstubAllGlobals());

const params = (locale: string) => ({ params: Promise.resolve({ locale }) });

it.each([
    {
        locale: 'vi',
        path: '/',
        title: 'vkara - Hát karaoke cùng nhau trực tuyến',
        ogLocale: 'vi_VN',
    },
    { locale: 'en', path: '/en', title: 'vkara - Sing karaoke together online', ogLocale: 'en_US' },
])(
    'renders the $locale document and publishes matching localized metadata',
    async ({ locale, path, title, ogLocale }) => {
        const input = params(locale);
        const metadata = await generateMetadata(input);
        expect(metadata).toMatchObject({
            title: { default: title },
            alternates: { canonical: path, languages: { 'x-default': '/', vi: '/', en: '/en' } },
            openGraph: { title, locale: ogLocale, url: path },
        });

        state.locale = locale === 'en' ? 'vi' : 'en';
        const html = renderToStaticMarkup(
            await RootLayout({ ...input, children: h('main', null, 'Room') }),
        );
        expect(html).toContain(`<html lang="${locale}" dir="ltr">`);
        expect(html).toContain(`data-provider-locale="${locale}"><main>Room</main>`);
        expect(html).toContain(`"inLanguage":"${ogLocale.replace('_', '-')}"`);
        expect(html).toContain(title);
        for (const src of ['/tv-polyfills.js', '/translate-dom-guard.js']) {
            expect(html).toContain(`src="${src}" data-next-strategy="beforeInteractive"`);
        }
        expect(html).not.toContain('data-ga-id');
    },
);

it('includes Google Analytics only when a measurement ID is supplied', async () => {
    state.analyticsId = 'G-TEST';
    const html = renderToStaticMarkup(await RootLayout({ ...params('en'), children: null }));
    expect(html).toContain('data-ga-id="G-TEST"');
});

it('routes unsupported locale requests to Next’s 404 before selecting translations', async () => {
    const input = params('fr');
    const notFound = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
    await expect(generateMetadata(input)).rejects.toMatchObject(notFound);
    await expect(RootLayout({ ...input, children: null })).rejects.toMatchObject(notFound);
    expect(state.locale).toBe('');
});
