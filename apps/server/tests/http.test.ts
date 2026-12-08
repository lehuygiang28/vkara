import { describe, expect, it } from 'vitest';

import { createRoomActor } from '../src/actor';
import { createApp } from '../src/app';
import { readJsonBody } from '../src/http';
import { memoryRoomStore } from '../src/store';

function testApp(options?: Parameters<typeof createApp>[1]) {
    const actor = createRoomActor({ store: memoryRoomStore() });
    return createApp(actor, options).app;
}

describe('readJsonBody', () => {
    it('rejects text that is not JSON', async () => {
        await expect(readJsonBody(async () => JSON.parse('nope'))).resolves.toEqual({ ok: false });
    });

    it('returns a parsed object', async () => {
        await expect(readJsonBody(async () => JSON.parse('{"query":"a"}'))).resolves.toEqual({
            ok: true,
            value: { query: 'a' },
        });
    });
});

describe('youtube HTTP routes', () => {
    it('returns 400 when the search body is not JSON', async () => {
        const response = await testApp().request('http://localhost/search', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: 'nope',
        });

        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ code: 'invalidMessage' });
    });

    it('returns 502 when the search provider fails', async () => {
        const app = testApp({
            search: async () => {
                throw new Error('down');
            },
        });
        const response = await app.request('http://localhost/search', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ query: 'karaoke' }),
        });

        expect(response.status).toBe(502);
        expect(await response.json()).toEqual({ code: 'upstream' });
    });

    it('returns the playlist title from the provider', async () => {
        const app = testApp({
            playlist: async () => ({
                playlist: { id: 'P1', title: 'Night', videoCount: 0 },
                videos: [],
            }),
        });
        const response = await app.request('http://localhost/playlist', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ playlistUrlOrId: 'P1' }),
        });

        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ playlist: { title: 'Night' } });
    });

    it('serves a repeated search from the cache', async () => {
        let calls = 0;
        const page = {
            items: [
                {
                    id: 'song-1',
                    duration: 30,
                    duration_formatted: '0:30',
                    title: 'Song',
                    type: 'video',
                    uploadedAt: '',
                    url: 'https://www.youtube.com/watch?v=song-1',
                    views: 1,
                    channels: [{ name: 'Channel', verified: false }],
                    thumbnails: [{ url: 'https://i.ytimg.com/vi/song-1/default.jpg' }],
                },
            ],
            continuation: null,
        };
        const app = testApp({
            search: async () => {
                calls += 1;
                return page;
            },
        });
        const request = () =>
            app.request('http://localhost/search', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ query: 'karaoke' }),
            });

        const first = await request();
        const second = await request();
        expect(await first.json()).toEqual(page);
        expect(await second.json()).toEqual(page);
        expect(calls).toBe(1);
    });

    it('does not cache a search continuation', async () => {
        let calls = 0;
        const app = testApp({
            search: async (_query, continuation) => {
                calls += 1;
                return { items: [], continuation: continuation ? null : 'next' };
            },
        });
        const request = (continuation?: string) =>
            app.request('http://localhost/search', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    query: 'karaoke',
                    ...(continuation ? { continuation } : {}),
                }),
            });

        await request();
        await request('next');
        await request('next');
        expect(calls).toBe(3);
    });

    it('does not cache a first page that still has a continuation', async () => {
        let calls = 0;
        const app = testApp({
            search: async () => {
                calls += 1;
                return { items: [], continuation: `cursor-${calls}` };
            },
        });
        const request = () =>
            app.request('http://localhost/search', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ query: 'karaoke' }),
            });

        const first = await request();
        const second = await request();
        expect(await first.json()).toEqual({ items: [], continuation: 'cursor-1' });
        expect(await second.json()).toEqual({ items: [], continuation: 'cursor-2' });
        expect(calls).toBe(2);
    });
});
