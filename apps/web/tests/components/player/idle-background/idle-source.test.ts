import { describe, expect, it } from 'vitest';

import { idleSourceKey, normalizeIdleSource } from '@/components/player/idle-background/idle-source';

const firstId = 'dQw4w9WgXcQ';
const secondId = 'abc_DEF-123';

describe('normalizeIdleSource', () => {
    it('accepts a playlist descriptor and strips extra fields', () => {
        expect(
            normalizeIdleSource({ type: 'playlist', listId: 'PLRifuE5ieefo', extra: true }),
        ).toEqual({ type: 'playlist', listId: 'PLRifuE5ieefo' });
    });

    it('drops invalid video IDs and preserves the order of valid IDs', () => {
        expect(
            normalizeIdleSource({
                type: 'videos',
                videoIds: [secondId, 'bad', 123, firstId, `${firstId}!`],
            }),
        ).toEqual({ type: 'videos', videoIds: [secondId, firstId] });
    });

    it.each([1, 50])('accepts a descriptor with %i valid video IDs', (count) => {
        const videoIds = Array.from({ length: count }, (_, i) => `video${String(i).padStart(6, '0')}`);
        const source = { type: 'videos', videoIds };
        expect(normalizeIdleSource(source)).toEqual(source);
    });

    it.each([
        { value: undefined },
        { value: null },
        { value: 'PLRifuE5ieefo' },
        { value: [] },
        { value: {} },
        { value: { type: 'other', listId: 'PLRifuE5ieefo' } },
        { value: { type: 'playlist' } },
        { value: { type: 'playlist', listId: 123 } },
        { value: { type: 'playlist', listId: 'short' } },
        { value: { type: 'playlist', listId: 'bad!playlist' } },
        { value: { type: 'playlist', listId: 'a'.repeat(65) } },
        { value: { type: 'videos' } },
        { value: { type: 'videos', videoIds: firstId } },
        { value: { type: 'videos', videoIds: [] } },
        { value: { type: 'videos', videoIds: [null, 'bad', 'abcd!fghijk'] } },
        {
            value: {
                type: 'videos',
                videoIds: Array.from({ length: 51 }, (_, i) => `video${String(i).padStart(6, '0')}`),
            },
        },
    ])('rejects $value', ({ value }) => {
        expect(normalizeIdleSource(value)).toBeNull();
    });
});

describe('idleSourceKey', () => {
    it('keys equal descriptors alike and distinguishes list IDs, source types, and video order', () => {
        const playlistKey = idleSourceKey({ type: 'playlist', listId: firstId });
        const videosKey = idleSourceKey({ type: 'videos', videoIds: [firstId, secondId] });

        expect(playlistKey).toBe(idleSourceKey({ type: 'playlist', listId: firstId }));
        expect(videosKey).toBe(idleSourceKey({ type: 'videos', videoIds: [firstId, secondId] }));
        expect(playlistKey).not.toBe(idleSourceKey({ type: 'playlist', listId: secondId }));
        expect(playlistKey).not.toBe(idleSourceKey({ type: 'videos', videoIds: [firstId] }));
        expect(videosKey).not.toBe(idleSourceKey({ type: 'videos', videoIds: [secondId, firstId] }));
    });
});
