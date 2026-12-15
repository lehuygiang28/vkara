// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

import {
    createIdlePlaylistController,
    type IdlePlayerLike,
    YT_STATE,
} from '@/components/player/idle-background/idle-playlist-controller';

function setup() {
    const iframe = document.createElement('iframe');
    iframe.tabIndex = 0;
    iframe.src = 'https://www.youtube-nocookie.com/embed/videoseries';
    const player = {
        mute: vi.fn(),
        unMute: vi.fn(),
        stopVideo: vi.fn(),
        destroy: vi.fn(),
        playVideoAt: vi.fn<IdlePlayerLike['playVideoAt']>(),
        nextVideo: vi.fn(),
        getPlaylist: vi.fn<IdlePlayerLike['getPlaylist']>().mockReturnValue(['a', 'b', 'c']),
        getPlaylistIndex: vi.fn<IdlePlayerLike['getPlaylistIndex']>().mockReturnValue(1),
        getIframe: vi.fn(() => iframe),
    };
    const onFailure = vi.fn();
    const controller = createIdlePlaylistController({ onFailure });
    controller.onReady(player);
    return { controller, iframe, onFailure, player };
}

describe('createIdlePlaylistController', () => {
    it('mutes the player and removes its iframe from the tab order on ready', () => {
        const { iframe, player } = setup();

        expect(player.mute).toHaveBeenCalledOnce();
        expect(iframe.tabIndex).toBe(-1);
        expect(player.unMute).not.toHaveBeenCalled();
    });

    it('wraps to the first item when the last item ends', () => {
        const { controller, player } = setup();
        player.getPlaylistIndex.mockReturnValue(2);

        controller.onStateChange(YT_STATE.ENDED);

        expect(player.playVideoAt).toHaveBeenCalledExactlyOnceWith(0);
        expect(player.nextVideo).not.toHaveBeenCalled();
    });

    it('lets YouTube advance when a middle item ends', () => {
        const { controller, player } = setup();

        controller.onStateChange(YT_STATE.ENDED);

        expect(player.playVideoAt).not.toHaveBeenCalled();
        expect(player.nextVideo).not.toHaveBeenCalled();
    });

    it.each([2, 5, 100, 101, 150])('advances past a middle item with error %i', (code) => {
        const { controller, onFailure, player } = setup();

        controller.onError(code);

        expect(player.nextVideo).toHaveBeenCalledOnce();
        expect(player.playVideoAt).not.toHaveBeenCalled();
        expect(onFailure).not.toHaveBeenCalled();
    });

    it('wraps to the first item when the last item errors', () => {
        const { controller, player } = setup();
        player.getPlaylistIndex.mockReturnValue(2);

        controller.onError(150);

        expect(player.playVideoAt).toHaveBeenCalledExactlyOnceWith(0);
        expect(player.nextVideo).not.toHaveBeenCalled();
    });

    it('ignores unknown error codes', () => {
        const { controller, onFailure, player } = setup();
        player.getPlaylist.mockReturnValue([]);

        controller.onError(999);

        expect(player.nextVideo).not.toHaveBeenCalled();
        expect(player.playVideoAt).not.toHaveBeenCalled();
        expect(onFailure).not.toHaveBeenCalled();
    });

    it('reports failure once after every item errors and ignores later player events', () => {
        const { controller, onFailure, player } = setup();

        controller.onError(2);
        controller.onError(5);
        expect(onFailure).not.toHaveBeenCalled();
        controller.onError(100);
        expect(onFailure).toHaveBeenCalledOnce();

        controller.onReady(player);
        controller.onStateChange(YT_STATE.PLAYING);
        player.getPlaylistIndex.mockReturnValue(2);
        controller.onStateChange(YT_STATE.ENDED);
        controller.onError(101);

        expect(onFailure).toHaveBeenCalledOnce();
        expect(player.mute).toHaveBeenCalledOnce();
        expect(player.nextVideo).toHaveBeenCalledTimes(2);
        expect(player.playVideoAt).not.toHaveBeenCalled();
    });

    it('starts counting errors again after a successful play', () => {
        const { controller, onFailure, player } = setup();

        for (const code of [2, 5, 100, 101, 150]) {
            controller.onError(code);
            controller.onStateChange(YT_STATE.PLAYING);
        }

        expect(player.nextVideo).toHaveBeenCalledTimes(5);
        expect(onFailure).not.toHaveBeenCalled();
    });

    it.each([
        { condition: 'empty', playlist: [] },
        { condition: 'null', playlist: null },
        { condition: 'undefined', playlist: undefined },
    ])('reports failure immediately when the playlist is $condition', ({ playlist }) => {
        const { controller, onFailure, player } = setup();
        player.getPlaylist.mockReturnValue(playlist);

        controller.onError(100);

        expect(onFailure).toHaveBeenCalledOnce();
        expect(player.nextVideo).not.toHaveBeenCalled();
        expect(player.playVideoAt).not.toHaveBeenCalled();
    });

    it('stops and blanks the iframe once, then ignores later events', () => {
        const { controller, iframe, onFailure, player } = setup();
        player.getPlaylist.mockReturnValue(['a']);
        player.getPlaylistIndex.mockReturnValue(0);

        controller.dispose();
        controller.dispose();
        controller.onReady(player);
        controller.onStateChange(YT_STATE.PLAYING);
        controller.onStateChange(YT_STATE.ENDED);
        controller.onError(100);

        expect(player.stopVideo).toHaveBeenCalledOnce();
        expect(iframe.src).toBe('about:blank');
        expect(player.destroy).not.toHaveBeenCalled();
        expect(player.mute).toHaveBeenCalledOnce();
        expect(player.playVideoAt).not.toHaveBeenCalled();
        expect(player.nextVideo).not.toHaveBeenCalled();
        expect(onFailure).not.toHaveBeenCalled();
    });

    it('still blanks the iframe if stopping the video throws', () => {
        const { controller, iframe, player } = setup();
        player.stopVideo.mockImplementation(() => {
            throw new Error('Player unavailable');
        });

        expect(() => controller.dispose()).not.toThrow();
        expect(iframe.src).toBe('about:blank');
    });
});
