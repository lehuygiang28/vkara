import { describe, expect, it } from 'vitest';

import { buildPublicConfig } from '@/modules/public-config';

const idlePlaylist = { type: 'playlist', listId: 'PLRifuE5ieefo' };

describe('buildPublicConfig', () => {
    it('reflects VKARA_EXPERIMENTS on the API', () => {
        expect(buildPublicConfig({ VKARA_EXPERIMENTS: '1' })).toEqual({
            experimentsEnabled: true,
            idlePlaylist,
        });
        expect(buildPublicConfig({ VKARA_EXPERIMENTS: '0' })).toEqual({
            experimentsEnabled: false,
            idlePlaylist,
        });
        expect(buildPublicConfig({})).toEqual({ experimentsEnabled: false, idlePlaylist });
    });

    it('exposes null when the runtime playlist setting is explicitly empty', () => {
        expect(buildPublicConfig({}, { idlePlaylistUrl: '' }).idlePlaylist).toBeNull();
    });

    it('exposes the normalized custom playlist', () => {
        const listId = 'PL_custom-123456789';
        const idlePlaylistUrl = `https://youtu.be/dQw4w9WgXcQ?list=${listId}`;
        expect(buildPublicConfig({}, { idlePlaylistUrl }).idlePlaylist).toEqual({
            type: 'playlist',
            listId,
        });
    });
});
