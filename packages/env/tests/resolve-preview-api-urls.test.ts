import { describe, expect, it } from 'vitest';

import {
    applyPreviewApiUrlEnvOverrides,
    resolvePreviewApiUrls,
} from '../src/resolve-preview-api-urls';

describe('resolvePreviewApiUrls', () => {
    const prodApi = 'https://vkara-api.giang.io.vn';
    const separateTiktok = 'https://vkara-tiktok-api.giang.io.vn';

    it.each([[prodApi, '/tiktok'], ['invalid-url', separateTiktok], [undefined, separateTiktok]])(
        'preserves the TikTok endpoint when %s and %s cannot be matched by host', (api, tiktok) => {
            const target = { VERCEL_ENV: 'preview', VERCEL_GIT_PULL_REQUEST_ID: '8',
                NEXT_PUBLIC_API_URL: api, NEXT_PUBLIC_TIKTOK_API_URL: tiktok };
            applyPreviewApiUrlEnvOverrides(target);
            expect(target.NEXT_PUBLIC_API_URL).toBe('https://pr-8-vkara-api.giang.io.vn');
            expect(target.NEXT_PUBLIC_TIKTOK_API_URL).toBe(tiktok);
        },
    );

    it('returns Coolify preview URLs for Vercel preview + PR id', () => {
        expect(
            resolvePreviewApiUrls({
                VERCEL_ENV: 'preview',
                VERCEL_GIT_PULL_REQUEST_ID: '24',
                NEXT_PUBLIC_API_URL: prodApi,
                NEXT_PUBLIC_TIKTOK_API_URL: prodApi,
            }),
        ).toEqual({
            NEXT_PUBLIC_API_URL: 'https://pr-24-vkara-api.giang.io.vn',
            NEXT_PUBLIC_WS_URL: 'wss://pr-24-vkara-api.giang.io.vn/ws',
            NEXT_PUBLIC_TIKTOK_API_URL: 'https://pr-24-vkara-api.giang.io.vn',
        });
    });

    it('uses a custom host template', () => {
        expect(
            resolvePreviewApiUrls({
                VERCEL_ENV: 'preview',
                VERCEL_GIT_PULL_REQUEST_ID: '7',
                VKARA_PREVIEW_API_HOST_TEMPLATE: 'api-pr-{pr}.example.test',
            }),
        ).toEqual({
            NEXT_PUBLIC_API_URL: 'https://api-pr-7.example.test',
            NEXT_PUBLIC_WS_URL: 'wss://api-pr-7.example.test/ws',
            NEXT_PUBLIC_TIKTOK_API_URL: 'https://api-pr-7.example.test',
        });
    });

    it('does not override TikTok when it uses a separate host', () => {
        expect(
            resolvePreviewApiUrls({
                VERCEL_ENV: 'preview',
                VERCEL_GIT_PULL_REQUEST_ID: '24',
                NEXT_PUBLIC_API_URL: prodApi,
                NEXT_PUBLIC_TIKTOK_API_URL: separateTiktok,
            }),
        ).toEqual({
            NEXT_PUBLIC_API_URL: 'https://pr-24-vkara-api.giang.io.vn',
            NEXT_PUBLIC_WS_URL: 'wss://pr-24-vkara-api.giang.io.vn/ws',
        });
    });

    it('overrides TikTok when unset (defaults to main API at runtime)', () => {
        expect(
            resolvePreviewApiUrls({
                VERCEL_ENV: 'preview',
                VERCEL_GIT_PULL_REQUEST_ID: '3',
                NEXT_PUBLIC_API_URL: prodApi,
            }),
        ).toMatchObject({
            NEXT_PUBLIC_TIKTOK_API_URL: 'https://pr-3-vkara-api.giang.io.vn',
        });
    });

    it('returns nothing for production', () => {
        expect(
            resolvePreviewApiUrls({
                VERCEL_ENV: 'production',
                VERCEL_GIT_PULL_REQUEST_ID: '24',
                NEXT_PUBLIC_API_URL: prodApi,
            }),
        ).toBeUndefined();
    });

    it('returns nothing for preview without a PR id', () => {
        expect(
            resolvePreviewApiUrls({
                VERCEL_ENV: 'preview',
                NEXT_PUBLIC_API_URL: prodApi,
            }),
        ).toBeUndefined();
        expect(
            resolvePreviewApiUrls({
                VERCEL_ENV: 'preview',
                VERCEL_GIT_PULL_REQUEST_ID: '0',
            }),
        ).toBeUndefined();
    });

    it('returns nothing when opted out', () => {
        expect(
            resolvePreviewApiUrls({
                VERCEL_ENV: 'preview',
                VERCEL_GIT_PULL_REQUEST_ID: '24',
                VKARA_PREVIEW_API: 'off',
                NEXT_PUBLIC_API_URL: prodApi,
            }),
        ).toBeUndefined();
    });
});

describe('applyPreviewApiUrlEnvOverrides', () => {
    it('mutates the target env record', () => {
        const target: Record<string, string | undefined> = {
            VERCEL_ENV: 'preview',
            VERCEL_GIT_PULL_REQUEST_ID: '24',
            NEXT_PUBLIC_API_URL: 'https://vkara-api.giang.io.vn',
            NEXT_PUBLIC_WS_URL: 'wss://vkara-api.giang.io.vn/ws',
        };
        applyPreviewApiUrlEnvOverrides(target);
        expect(target.NEXT_PUBLIC_API_URL).toBe('https://pr-24-vkara-api.giang.io.vn');
        expect(target.NEXT_PUBLIC_WS_URL).toBe('wss://pr-24-vkara-api.giang.io.vn/ws');
    });
});
