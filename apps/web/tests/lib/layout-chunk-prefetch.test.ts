import { beforeEach, describe, expect, it, vi } from 'vitest';

const chunkLoads = vi.hoisted(() => ({
    player: vi.fn(),
    remote: vi.fn(),
    tabs: vi.fn(),
}));

type LayoutChunkPrefetch = typeof import('@/lib/layout-chunk-prefetch');

describe('layout chunk prefetch', () => {
    let layoutPrefetch: LayoutChunkPrefetch;

    beforeEach(async () => {
        vi.resetModules();
        chunkLoads.player.mockClear();
        chunkLoads.remote.mockClear();
        chunkLoads.tabs.mockClear();

        vi.doMock('@/components/pages/youtube/PlayerColumn', () => {
            chunkLoads.player();
            return { __esModule: true, default: {} };
        });
        vi.doMock('@/components/pages/youtube/RemoteShell', () => {
            chunkLoads.remote();
            return { __esModule: true, default: {} };
        });
        vi.doMock('@/components/pages/youtube/PlayerControlsTabs', () => {
            chunkLoads.tabs();
            return { __esModule: true, default: {} };
        });

        layoutPrefetch = await import('@/lib/layout-chunk-prefetch');
    });

    it('loads only the player column chunk from prefetchPlayerColumn', async () => {
        layoutPrefetch.prefetchPlayerColumn();
        await vi.dynamicImportSettled();

        expect(chunkLoads.player).toHaveBeenCalledTimes(1);
        expect(chunkLoads.remote).not.toHaveBeenCalled();
        expect(chunkLoads.tabs).not.toHaveBeenCalled();
    });

    it('loads only the remote shell chunk from prefetchRemoteShell', async () => {
        layoutPrefetch.prefetchRemoteShell();
        await vi.dynamicImportSettled();

        expect(chunkLoads.remote).toHaveBeenCalledTimes(1);
        expect(chunkLoads.player).not.toHaveBeenCalled();
        expect(chunkLoads.tabs).not.toHaveBeenCalled();
    });

    it('loads only the controls tabs chunk from prefetchPlayerControlsTabs', async () => {
        layoutPrefetch.prefetchPlayerControlsTabs();
        await vi.dynamicImportSettled();

        expect(chunkLoads.tabs).toHaveBeenCalledTimes(1);
        expect(chunkLoads.player).not.toHaveBeenCalled();
        expect(chunkLoads.remote).not.toHaveBeenCalled();
    });

    it('loads only the remote shell chunk in remote layout mode', async () => {
        layoutPrefetch.prefetchLayoutChunksForMode('remote');
        await vi.dynamicImportSettled();

        expect(chunkLoads.remote).toHaveBeenCalledTimes(1);
        expect(chunkLoads.player).not.toHaveBeenCalled();
        expect(chunkLoads.tabs).not.toHaveBeenCalled();
    });

    it('loads only the player column chunk in player layout mode', async () => {
        layoutPrefetch.prefetchLayoutChunksForMode('player');
        await vi.dynamicImportSettled();

        expect(chunkLoads.player).toHaveBeenCalledTimes(1);
        expect(chunkLoads.remote).not.toHaveBeenCalled();
        expect(chunkLoads.tabs).not.toHaveBeenCalled();
    });

    it('loads remote and player chunks in both layout mode', async () => {
        layoutPrefetch.prefetchLayoutChunksForMode('both');
        await vi.dynamicImportSettled();

        expect(chunkLoads.player).toHaveBeenCalledTimes(1);
        expect(chunkLoads.remote).toHaveBeenCalledTimes(1);
        expect(chunkLoads.tabs).not.toHaveBeenCalled();
    });
});