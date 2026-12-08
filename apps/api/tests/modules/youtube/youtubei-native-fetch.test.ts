import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from 'youtubei';

import {
    ensureYoutubeiNativeFetch,
    joinYoutubeiRequestUrl,
} from '@/modules/youtube/youtubei-native-fetch';
import { appendFile } from 'node:fs/promises';

vi.mock('node:fs/promises', () => ({ appendFile: vi.fn().mockResolvedValue(undefined) }));
afterEach(() => vi.unstubAllGlobals());

describe('joinYoutubeiRequestUrl', () => {
    it('normalizes youtubei request URLs without double slashes', () => {
        const url = joinYoutubeiRequestUrl('www.youtube.com', '/youtubei/v1/browse', {
            key: 'abc',
            prettyPrint: 'false',
        });

        expect(url).toBe('https://www.youtube.com/youtubei/v1/browse?key=abc&prettyPrint=false');
        expect(url).not.toContain('//youtubei');
    });

    it('preserves the existing query of an absolute endpoint and updates supplied keys', () => {
        expect(
            joinYoutubeiRequestUrl(
                'www.youtube.com',
                'https://www.youtube.com/watch?v=old&lang=en',
                { v: 'new' },
            ),
        ).toBe('https://www.youtube.com/watch?v=new&lang=en');
        expect(joinYoutubeiRequestUrl('www.youtube.com/', '/youtubei/v1/browse')).toBe(
            'https://www.youtube.com/youtubei/v1/browse',
        );
    });
});

it('patches each client once and sends parsed data and cookies through native fetch', async () => {
    const client = new Client();
    const response = Response.json(
        { title: 'Karaoke' },
        { headers: { 'set-cookie': 'VISITOR=fixture' } },
    );
    const fetch = vi.fn().mockResolvedValueOnce(response).mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal('fetch', fetch);
    ensureYoutubeiNativeFetch(client);
    expect(
        await client.http.post('/youtubei/v1/browse', { data: { browseId: 'karaoke' } }),
    ).toEqual({ data: { title: 'Karaoke' } });
    ensureYoutubeiNativeFetch(client);
    await client.http.get('/youtubei/v1/browse');
    expect(fetch).toHaveBeenNthCalledWith(
        1,
        expect.stringContaining('https://www.youtube.com/youtubei/v1/browse'),
        expect.objectContaining({
            method: 'POST',
            body: expect.stringContaining('"browseId":"karaoke"'),
        }),
    );
    expect(fetch).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining('https://www.youtube.com/youtubei/v1/browse'),
        expect.objectContaining({
            headers: expect.objectContaining({ cookie: 'VISITOR=fixture' }),
        }),
    );
});

it('uses the authorized player token and logs decoded responses when configured', async () => {
    const client = new Client({
        initialCookie: 'VISITOR=fixture',
        rawResponseLogPath: 'fixture-responses.jsonl',
    });
    const http = client.http;
    http.oauth.enabled = true;
    http.oauth.token = 'fixture-token';
    http.oauth.expiresAt = new Date(Date.now() + 3600_000);
    const fetch = vi
        .fn()
        .mockImplementation(async () => Response.json({ playabilityStatus: { status: 'OK' } }));
    vi.stubGlobal('fetch', fetch);
    ensureYoutubeiNativeFetch(client);
    await http.post('/youtubei/v1/player', { data: { videoId: 'karaoke0001' } });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(init?.headers).toHaveProperty('Authorization', 'Bearer fixture-token');
    expect(init?.headers).not.toHaveProperty('cookie');
    expect(appendFile).toHaveBeenCalledWith(
        'fixture-responses.jsonl',
        `${JSON.stringify({
            url,
            response: { playabilityStatus: { status: 'OK' } },
        })}\n`,
    );
});
