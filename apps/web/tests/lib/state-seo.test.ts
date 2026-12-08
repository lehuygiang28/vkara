import { beforeEach, expect, it, vi } from 'vitest';

import robots from '@/app/robots';
import sitemap from '@/app/sitemap';
import { buildPageMetadata } from '@/lib/seo/metadata';
import { buildStructuredData } from '@/lib/seo/structured-data';

const env = vi.hoisted(() => ({
    NEXT_PUBLIC_APP_URL: ' https://karaoke.example.test ',
    VERCEL_URL: 'preview.example.test',
    VERCEL_ENV: 'production',
    NODE_ENV: 'production',
    GOOGLE_SITE_VERIFICATION: '',
}));
vi.mock('@/env', () => ({ env }));

const copy = {
    title: 'Sing together',
    description: 'A shared karaoke room',
    siteName: 'VKara',
    keywords: ' karaoke, , duet , music ',
    ogImageAlt: 'A karaoke room',
};

beforeEach(() => {
    env.VERCEL_ENV = 'production';
    env.GOOGLE_SITE_VERIFICATION = '';
});

it.each([
    { locale: 'vi', path: '/', ogLocale: 'vi_VN', ogAlternate: 'en_US', language: 'vi-VN' },
    { locale: 'en', path: '/en', ogLocale: 'en_US', ogAlternate: 'vi_VN', language: 'en-US' },
] as const)(
    'keeps SEO URLs aligned for $locale',
    ({ locale, path, ogLocale, ogAlternate, language }) => {
        const origin = 'https://karaoke.example.test';
        const page = `${origin}${path}`;
        const metadata = buildPageMetadata(locale, copy);
        expect(metadata.metadataBase?.href).toBe(`${origin}/`);
        expect(metadata.alternates).toEqual({
            canonical: path,
            languages: { 'x-default': '/', vi: '/', en: '/en' },
        });
        expect(metadata.openGraph).toMatchObject({
            url: path,
            locale: ogLocale,
            alternateLocale: [ogAlternate],
        });
        expect(metadata.keywords).toEqual(['karaoke', 'duet', 'music']);
        expect(sitemap().map(({ url }) => url)).toEqual([`${origin}/`, `${origin}/en`]);

        const [application, website] = buildStructuredData({ locale, ...copy });
        expect(application).toMatchObject({
            '@type': 'WebApplication',
            url: page,
            inLanguage: language,
        });
        expect(website).toMatchObject({
            '@type': 'WebSite',
            url: origin,
            potentialAction: {
                '@type': 'SearchAction',
                target: { urlTemplate: `${page}?q={search_term_string}` },
                'query-input': 'required name=search_term_string',
            },
        });
    },
);

it('blocks crawlers on Vercel previews even when Next runs in production mode', () => {
    env.VERCEL_ENV = 'preview';
    expect(robots()).toEqual({ rules: { userAgent: '*', disallow: '/' } });

    env.VERCEL_ENV = 'production';
    expect(robots()).toEqual({
        rules: { userAgent: '*', allow: '/', disallow: ['/api/', '/_next/'] },
        sitemap: 'https://karaoke.example.test/sitemap.xml',
        host: 'https://karaoke.example.test',
    });
});

it('includes Google verification only when a value is configured', () => {
    expect(buildPageMetadata('en', copy)).not.toHaveProperty('verification');
    env.GOOGLE_SITE_VERIFICATION = 'test-verification';
    expect(buildPageMetadata('en', copy).verification).toEqual({ google: 'test-verification' });
});
