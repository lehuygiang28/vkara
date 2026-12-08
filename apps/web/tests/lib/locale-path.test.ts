import { describe, expect, it } from 'vitest';

import {
    APP_LOCALES,
    buildLocalePrefixedPath,
    buildLocaleSharePath,
    buildTvPublicPath,
    getLocalePublicPath,
    DEFAULT_APP_LOCALE,
    isAppLocale,
    stripLocaleFromPath,
} from '@/lib/locale-path';

describe('isAppLocale', () => {
    it('accepts supported locales only', () => {
        for (const locale of APP_LOCALES) {
            expect(isAppLocale(locale)).toBe(true);
        }
        expect(isAppLocale('fr')).toBe(false);
        expect(isAppLocale('')).toBe(false);
    });
});

it('normalizes recovered locale roots and relative paths for both languages', () => {
    expect(stripLocaleFromPath('/envi')).toEqual({ locale: 'vi', cleanPath: '/' });
    expect(buildLocalePrefixedPath('search', 'vi')).toBe('/search');
    expect(buildLocalePrefixedPath('search', 'en')).toBe('/en/search');
    expect(buildTvPublicPath('vi')).toBe('/tv');
    expect(buildTvPublicPath('en')).toBe('/en/tv');
});

describe('getLocalePublicPath', () => {
    it('omits prefix for default locale', () => {
        expect(getLocalePublicPath(DEFAULT_APP_LOCALE)).toBe('/');
        expect(getLocalePublicPath('en')).toBe('/en');
    });
});

describe('stripLocaleFromPath', () => {
    it('strips single locale prefix', () => {
        expect(stripLocaleFromPath('/en/search')).toEqual({
            locale: 'en',
            cleanPath: '/search',
        });
        expect(stripLocaleFromPath('/vi')).toEqual({ locale: 'vi', cleanPath: '/' });
    });

    it('leaves non-locale paths untouched', () => {
        expect(stripLocaleFromPath('/search')).toEqual({
            locale: null,
            cleanPath: '/search',
        });
    });

    it('parses concatenated locale blobs like /vien', () => {
        expect(stripLocaleFromPath('/vien/room')).toEqual({
            locale: 'en',
            cleanPath: '/room',
        });
    });
});

describe('buildLocalePrefixedPath', () => {
    it('maps vi paths without prefix', () => {
        expect(buildLocalePrefixedPath('/en/foo', 'vi')).toBe('/foo');
    });

    it('prefixes en paths', () => {
        expect(buildLocalePrefixedPath('/foo', 'en')).toBe('/en/foo');
        expect(buildLocalePrefixedPath('/', 'en')).toBe('/en');
    });
});

it('builds english TV routes with a locale prefix', () => {
    expect(buildTvPublicPath('en')).toBe('/en/tv');
    expect(getLocalePublicPath('en')).toBe('/en');
});

describe('buildLocaleSharePath', () => {
    it('matches public locale root', () => {
        expect(buildLocaleSharePath('vi')).toBe('/');
        expect(buildLocaleSharePath('en')).toBe('/en');
    });
});

describe('buildLocalePrefixedPath edge cases', () => {
    it('rewrites en paths into the default locale without a prefix', () => {
        expect(buildLocalePrefixedPath('/en/settings', 'vi')).toBe('/settings');
        expect(buildLocalePrefixedPath('/vi/foo', 'en')).toBe('/en/foo');
    });

    it('accepts relative clean paths for the default locale', () => {
        expect(buildLocalePrefixedPath('join', 'vi')).toBe('/join');
    });
});

describe('stripLocaleFromPath edge cases', () => {
    it('ignores glued locale blobs that are not valid sequences', () => {
        expect(stripLocaleFromPath('/vx/room')).toEqual({
            locale: null,
            cleanPath: '/vx/room',
        });
    });

    it('strips repeated locale prefixes until the route is neutral', () => {
        expect(stripLocaleFromPath('/en/vi/search')).toEqual({
            locale: 'vi',
            cleanPath: '/search',
        });
    });

    it('parses glued multi-locale prefixes into the trailing locale', () => {
        expect(stripLocaleFromPath('/vivi/queue')).toEqual({
            locale: 'vi',
            cleanPath: '/queue',
        });
        expect(stripLocaleFromPath('/enen/settings')).toEqual({
            locale: 'en',
            cleanPath: '/settings',
        });
    });

    it('rejects glued blobs that break mid-token', () => {
        expect(stripLocaleFromPath('/vix/room')).toEqual({
            locale: null,
            cleanPath: '/vix/room',
        });
    });
});

describe('buildLocalePrefixedPath locale-only routes', () => {
    it('returns the locale root when the path is only a locale segment', () => {
        expect(buildLocalePrefixedPath('/en', 'en')).toBe('/en');
        expect(buildLocalePrefixedPath('/vi', 'vi')).toBe('/');
    });

    it('prefixes english paths that omit a leading slash', () => {
        expect(buildLocalePrefixedPath('room/join', 'en')).toBe('/en/room/join');
    });
});

describe('stripLocaleFromPath nested prefixes', () => {
    it('strips a default-locale prefix before secondary stripping', () => {
        expect(stripLocaleFromPath('/vi/room')).toEqual({
            locale: 'vi',
            cleanPath: '/room',
        });
        expect(stripLocaleFromPath('/vi/en/room')).toEqual({
            locale: 'en',
            cleanPath: '/room',
        });
    });
});
