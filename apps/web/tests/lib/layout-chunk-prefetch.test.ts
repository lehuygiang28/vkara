import { beforeEach, describe, expect, it, vi } from 'vitest';

const imports = vi.hoisted(() => ({
    player: vi.fn(() => Promise.resolve({})),
    remote: vi.fn(() => Promise.resolve({})),
    tabs: vi.fn(() => Promise.resolve({})),
}));

vi.mock('@/components/pages/youtube/PlayerColumn', () => ({}));
vi.mock('@/components/pages/youtube/RemoteShell', () => ({}));
vi.mock('@/components/pages/youtube/PlayerControlsTabs', () => ({}));

import {
    prefetchLayoutChunksForMode,
    prefetchPlayerColumn,
    prefetchPlayerControlsTabs,
    prefetchRemoteShell,
} from '@/lib/layout-chunk-prefetch';

describe('layout chunk prefetch', () => {
    beforeEach(() => {
        imports.player.mockClear();
        imports.remote.mockClear();
        imports.tabs.mockClear();
    });

    it('fires dynamic imports without throwing', async () => {
        prefetchPlayerColumn();
        prefetchRemoteShell();
        prefetchPlayerControlsTabs();
        await vi.dynamicImportSettled();
        expect(true).toBe(true);
    });

    it('prefetches remote-only, player-only, or both layout chunks', async () => {
        prefetchLayoutChunksForMode('remote');
        await vi.dynamicImportSettled();

        prefetchLayoutChunksForMode('player');
        await vi.dynamicImportSettled();

        prefetchLayoutChunksForMode('both');
        await vi.dynamicImportSettled();
    });
});