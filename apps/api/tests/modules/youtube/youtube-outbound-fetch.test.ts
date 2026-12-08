import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    getYoutubeOutboundTlsInit,
    isTransientYoutubeFetchError,
    youtubeOutboundFetch,
} from '@/modules/youtube/youtube-outbound-fetch';

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
});

describe('isTransientYoutubeFetchError', () => {
    it('detects Bun TLS verification errors', () => {
        const error = new Error('unknown certificate verification error');
        (error as NodeJS.ErrnoException).code = 'UNKNOWN_CERTIFICATE_VERIFICATION_ERROR';
        expect(isTransientYoutubeFetchError(error)).toBe(true);
    });

    it('detects stale socket messages without errno code', () => {
        expect(
            isTransientYoutubeFetchError(
                new Error(
                    'The socket connection was closed unexpectedly. For more information, pass `verbose: true`',
                ),
            ),
        ).toBe(true);
    });

    it('ignores non-network application errors', () => {
        expect(isTransientYoutubeFetchError(new Error('playlist not found'))).toBe(false);
        expect(isTransientYoutubeFetchError('connection reset')).toBe(false);
    });

    it('uses a nested network cause without trusting a malformed code', () => {
        expect(
            isTransientYoutubeFetchError(
                new TypeError('fetch failed', { cause: { code: 'EAI_AGAIN' } }),
            ),
        ).toBe(true);
        expect(
            isTransientYoutubeFetchError(new TypeError('fetch failed', { cause: { code: 502 } })),
        ).toBe(false);
    });
});

describe('getYoutubeOutboundTlsInit', () => {
    it('disables certificate verification when VKARA_TLS_INSECURE is enabled', () => {
        vi.stubEnv('VKARA_TLS_INSECURE', 'true');
        expect(getYoutubeOutboundTlsInit()).toEqual({ tls: { rejectUnauthorized: false } });
    });
});

describe('youtubeOutboundFetch', () => {
    it('retries transient failures with keepalive disabled', async () => {
        const fetchMock = vi
            .fn()
            .mockRejectedValueOnce(
                Object.assign(new Error('unknown certificate verification error'), {
                    code: 'UNKNOWN_CERTIFICATE_VERIFICATION_ERROR',
                }),
            )
            .mockResolvedValueOnce(new Response('ok', { status: 200 }));

        vi.stubGlobal('fetch', fetchMock);

        const response = await youtubeOutboundFetch('https://www.youtube.com/youtubei/v1/search');
        expect(response.status).toBe(200);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ keepalive: false });
    });

    it('propagates the last transient error after the configured retry budget', async () => {
        vi.useFakeTimers();
        const first = Object.assign(new Error('first network failure'), { code: 'ECONNRESET' });
        const last = Object.assign(new Error('second network failure'), { code: 'ETIMEDOUT' });
        const fetch = vi.fn().mockRejectedValueOnce(first).mockRejectedValueOnce(last);
        vi.stubGlobal('fetch', fetch);
        const rejected = expect(
            youtubeOutboundFetch('https://www.youtube.com/', { retries: 1, keepalive: true }),
        ).rejects.toBe(last);
        await vi.runAllTimersAsync();
        await rejected;
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(fetch.mock.calls.map(([, init]) => init.keepalive)).toEqual([true, false]);
    });

    it('does not retry an application error and respects the caller TLS options', async () => {
        const error = new Error('upstream response unreadable');
        const fetch = vi.fn().mockRejectedValue(error);
        vi.stubGlobal('fetch', fetch);
        await expect(
            youtubeOutboundFetch('https://www.youtube.com/', { tls: { rejectUnauthorized: true } }),
        ).rejects.toBe(error);
        expect(fetch).toHaveBeenCalledExactlyOnceWith(
            'https://www.youtube.com/',
            expect.objectContaining({ tls: { rejectUnauthorized: true } }),
        );
    });
});
