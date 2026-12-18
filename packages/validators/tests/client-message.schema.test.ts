import { describe, expect, it } from 'vitest';
import { wsClientMessageSchema } from '../src/ws/client-message';

const base = { id: 'request', timestamp: 1 };
const type = 'setIdleBackgroundSettings';

describe('setIdleBackgroundSettings', () => {
    it.each([
        {},
        {
            playlistUrl: 'https://youtube.com/playlist?list=PLRifuE5ieefo',
            enabled: false,
            defaultMuted: true,
            autoHideMinutes: 60,
        },
        { playlistUrl: null, enabled: null, defaultMuted: null, autoHideMinutes: null },
        { shuffle: false, startAtSeconds: 0 },
        { shuffle: true, startAtSeconds: 600 },
        { shuffle: null, startAtSeconds: null },
        { playlistUrl: '' },
    ])('parses optional settings and resets: %j', (settings) => {
        const message = { ...base, type, settings };
        expect(wsClientMessageSchema.safeParse(message)).toEqual({ success: true, data: message });
    });

    it.each([
        undefined,
        null,
        { playlist: { type: 'playlist', listId: 'PLRifuE5ieefo' } },
        { unexpected: true },
        { playlistUrl: 10 },
        { enabled: 'true' },
        { defaultMuted: 1 },
        { autoHideMinutes: '5' },
        { autoHideMinutes: 0 },
        { autoHideMinutes: 61 },
        { autoHideMinutes: 1.5 },
        { shuffle: 'true' },
        { shuffle: 1 },
        { startAtSeconds: -1 },
        { startAtSeconds: 601 },
        { startAtSeconds: 1.5 },
        { startAtSeconds: '10' },
        { startAtSeconds: NaN },
    ])('rejects malformed settings: %j', (settings) => {
        expect(wsClientMessageSchema.safeParse({ ...base, type, settings }).success).toBe(false);
    });
});

it.each([
    { type: 'ping' },
    { type: 'setShowQRInPlayer', show: false },
    { type: 'setCaptionsEnabled', enabled: true },
])('still parses existing messages: %j', (payload) => {
    const message = { ...base, ...payload };
    expect(wsClientMessageSchema.parse(message)).toEqual(message);
});
