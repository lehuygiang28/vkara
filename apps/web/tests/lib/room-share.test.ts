// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';

import { generateShareableUrl } from '@/lib/room-share';

describe('generateShareableUrl', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('builds an invite URL from the current origin and locale root', () => {
        vi.stubGlobal('window', {
            location: { origin: 'https://party.example' },
        });

        const url = generateShareableUrl({
            roomId: '4821',
            password: 'secret',
            locale: 'en',
        });

        expect(url).toBe('https://party.example/en?roomId=4821&password=secret');
    });

    it('returns a relative invite URL on the server', () => {
        vi.stubGlobal('window', undefined);

        const url = generateShareableUrl({
            roomId: '1234',
            password: '',
            locale: 'vi',
        });

        expect(url).toBe('?roomId=1234');
    });
});