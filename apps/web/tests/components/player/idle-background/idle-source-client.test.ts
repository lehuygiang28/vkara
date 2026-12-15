import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    loadIdleSource,
    resetIdleSourceForTests,
} from '@/components/player/idle-background/idle-source-client';
import { apiGet } from '@/services/client/api-client';

vi.mock('@/services/client/api-client', () => ({ apiGet: vi.fn() }));

const getConfig = vi.mocked(apiGet);

beforeEach(() => {
    resetIdleSourceForTests();
    getConfig.mockReset();
});

describe('loadIdleSource', () => {
    it('normalizes the payload and fetches config only once across concurrent and later loads', async () => {
        const videoId = 'dQw4w9WgXcQ';
        getConfig.mockResolvedValue({ idlePlaylist: { type: 'videos', videoIds: ['bad', videoId] } });
        const source = { type: 'videos', videoIds: [videoId] };

        expect(await Promise.all([loadIdleSource(), loadIdleSource()])).toEqual([source, source]);
        expect(await loadIdleSource()).toEqual(source);
        expect(getConfig).toHaveBeenCalledExactlyOnceWith('/config');
    });

    it('resolves to null on error and caches that result', async () => {
        getConfig.mockRejectedValueOnce(new Error('config unavailable')).mockResolvedValue({
            idlePlaylist: { type: 'playlist', listId: 'PLRifuE5ieefo' },
        });

        await expect(loadIdleSource()).resolves.toBeNull();
        await expect(loadIdleSource()).resolves.toBeNull();
        expect(getConfig).toHaveBeenCalledExactlyOnceWith('/config');
    });

    it('resolves to null when idlePlaylist is missing', async () => {
        getConfig.mockResolvedValue({ experimentsEnabled: false });

        await expect(loadIdleSource()).resolves.toBeNull();
        expect(getConfig).toHaveBeenCalledExactlyOnceWith('/config');
    });
});
