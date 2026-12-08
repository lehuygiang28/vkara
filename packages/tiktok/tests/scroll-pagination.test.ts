import { EventEmitter } from 'node:events';
import type { Page } from 'playwright';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TikTokEmptyProbeError } from '../src/errors';
import {
    loadMoreViaScroll,
    matchesSearchKeyword,
    waitForSearchScrollResponse,
} from '../src/scroll-pagination';

const url = 'https://www.tiktok.com/api/search/general/full/?keyword=karaoke';

function pageFixture(cardCount = 0) {
    const events = new EventEmitter();
    const wheel = vi.fn<(x: number, y: number) => Promise<void>>(async () => {});
    const scroll = vi.fn<(index: number) => Promise<void>>(async () => {});
    // The harness supplies only the Playwright methods the pagination code calls.
    const page = Object.assign(events, {
        locator: () => ({
            count: async () => cardCount,
            nth: (index: number) => ({ scrollIntoViewIfNeeded: () => scroll(index) }),
        }),
        mouse: { wheel },
        waitForTimeout: async () => {},
    }) as unknown as Page;
    function respond(responseUrl: string, body: string | Error) {
        const text = vi.fn(async () => {
            if (body instanceof Error) throw body;
            return body;
        });
        events.emit('response', { url: () => responseUrl, text });
        return text;
    }
    return { page, events, respond, scroll, wheel };
}

afterEach(() => vi.useRealTimers());

describe('matchesSearchKeyword', () => {
    it('matches general search URLs for keyword', () => {
        const url =
            'https://www.tiktok.com/api/search/general/full/?keyword=karaoke&cursor=12&count=12';
        expect(matchesSearchKeyword(url, 'karaoke')).toBe(true);
        expect(matchesSearchKeyword(url, 'bro')).toBe(false);
        expect(
            matchesSearchKeyword('https://www.tiktok.com/search?keyword=karaoke', 'karaoke'),
        ).toBe(false);
    });
});

it('ignores unrelated and stale responses and returns the matching signed batch', async () => {
    const { page, respond, events } = pageFixture();
    const result = waitForSearchScrollResponse(page, 'karaoke', 12, 1_000);
    const wrongKeyword = respond(`${url.replace('karaoke', 'dance')}&cursor=12`, '');
    const missingCursor = respond(url, '');
    const stale = respond(`${url}&cursor=11`, '');
    const signedUrl = `${url}&cursor=15&signature=fixture`;
    const json = { status_code: 203, data: [{ type: 1, item: { id: 'next' } }], cursor: 24 };
    respond(signedUrl, JSON.stringify(json));

    await expect(result).resolves.toEqual({ signedUrl, json });
    expect(wrongKeyword).not.toHaveBeenCalled();
    expect(missingCursor).not.toHaveBeenCalled();
    expect(stale).not.toHaveBeenCalled();
    expect(events.listenerCount('response')).toBe(0);
});

it.each([' ', new Error('Response body unavailable')])(
    'rejects an empty or unreadable body: %s',
    async (body) => {
        const { page, respond, events } = pageFixture();
        const result = waitForSearchScrollResponse(page, 'karaoke', 12, 1_000);
        respond(`${url}&cursor=12`, body);
        await expect(result).rejects.toBeInstanceOf(TikTokEmptyProbeError);
        expect(events.listenerCount('response')).toBe(0);
    },
);

it.each([
    ['{"status_code":203,"data":[]}', 'status_code=203): unknown'],
    ['{"status_code":429,"message":"slow down"}', 'status_code=429): slow down'],
])('rejects unsuccessful TikTok payload %s', async (body, message) => {
    const { page, respond, events } = pageFixture();
    const result = waitForSearchScrollResponse(page, 'karaoke', 12, 1_000);
    respond(`${url}&cursor=12`, body);
    await expect(result).rejects.toThrow(message);
    expect(events.listenerCount('response')).toBe(0);
});

it('loads a signed batch after scrolling the last cards even when cards detach', async () => {
    const { page, respond, scroll, wheel } = pageFixture(6);
    scroll.mockRejectedValue(new Error('Card detached'));
    const signedUrl = `${url}&cursor=12&signature=fixture`;
    wheel.mockImplementation(async () => {
        respond(signedUrl, '{"status_code":0,"cursor":24}');
    });

    await expect(loadMoreViaScroll(page, 'karaoke', 12)).resolves.toMatchObject({
        signedUrl,
        json: { cursor: 24 },
    });
    expect(scroll.mock.calls.map(([index]) => index)).toEqual([2, 3, 4, 5, 5]);
    expect(wheel).toHaveBeenCalledExactlyOnceWith(0, 900);
});

it('falls back to a larger wheel scroll without cards and stops listening on timeout', async () => {
    vi.useFakeTimers();
    const { page, wheel, events } = pageFixture();
    const result = loadMoreViaScroll(page, 'karaoke', 12);
    await vi.advanceTimersByTimeAsync(20_000);

    await expect(result).resolves.toBeNull();
    expect(wheel).toHaveBeenCalledExactlyOnceWith(0, 1_200);
    expect(events.listenerCount('response')).toBe(0);
});

it('ignores a nonnumeric cursor before accepting a valid pagination response', async () => {
    const { page, respond } = pageFixture();
    const result = waitForSearchScrollResponse(page, 'karaoke', 12, 1_000);
    respond(`${url}&cursor=bad`, '{"status_code":0,"cursor":999}');
    respond(`${url}&cursor=12`, '{"status_code":0,"cursor":24}');
    await expect(result).resolves.toMatchObject({ json: { cursor: 24 } });
});
