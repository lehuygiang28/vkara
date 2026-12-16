// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

import {
    createIdlePlaylistController,
    type IdlePlayerLike,
    YT_STATE,
} from '@/components/player/idle-background/idle-playlist-controller';

function setup({ ready = true, onPlaying, shuffle = false }: { ready?: boolean; onPlaying?: () => void; shuffle?: boolean } = {}) {
    const iframe = document.createElement('iframe');
    iframe.tabIndex = 0;
    iframe.src = 'https://www.youtube-nocookie.com/embed/videoseries';
    const player = {
        mute: vi.fn(),
        unMute: vi.fn(),
        isMuted: vi.fn(() => false),
        stopVideo: vi.fn(),
        pauseVideo: vi.fn(),
        destroy: vi.fn(),
        playVideoAt: vi.fn<IdlePlayerLike['playVideoAt']>(),
        seekTo: vi.fn(),
        getDuration: vi.fn(() => 120),
        nextVideo: vi.fn(),
        getPlaylist: vi.fn<IdlePlayerLike['getPlaylist']>().mockReturnValue(['a', 'b', 'c']),
        getPlaylistIndex: vi.fn<IdlePlayerLike['getPlaylistIndex']>().mockReturnValue(1),
        getIframe: vi.fn(() => iframe),
    };
    const onFailure = vi.fn();
    const controller = createIdlePlaylistController({ onFailure, onPlaying, shuffle });
    if (ready) controller.onReady(player);
    return { controller, iframe, onFailure, player };
}

describe('createIdlePlaylistController', () => {
    it('mutes the player and removes its iframe from the tab order on ready', () => {
        const { iframe, player } = setup();

        expect(player.mute).toHaveBeenCalledOnce();
        expect(iframe.tabIndex).toBe(-1);
        expect(player.unMute).not.toHaveBeenCalled();
    });

    it('always mutes first on ready, then applies the saved unmuted preference', () => {
        const { controller, player } = setup({ ready: false });
        controller.setMuted(false);
        controller.retryUnmute();
        expect(player.unMute).not.toHaveBeenCalled();

        controller.onReady(player);
        expect(player.mute).toHaveBeenCalledOnce();
        expect(player.unMute).toHaveBeenCalledOnce();
        expect(player.mute).toHaveBeenCalledBefore(player.unMute);
        expect(player.unMute).toHaveBeenCalledBefore(player.isMuted);
        expect(controller.isUnmutePending()).toBe(false);
        controller.retryUnmute();
        expect(player.unMute).toHaveBeenCalledOnce();
    });

    it.each(['unMute', 'isMuted'] as const)('keeps playback running and marks a retry pending when %s throws', (method) => {
        const { controller, player, onFailure } = setup();
        player[method].mockImplementationOnce(() => { throw new Error('Blocked'); });

        expect(() => controller.setMuted(false)).not.toThrow();
        expect(player.stopVideo).not.toHaveBeenCalled();
        expect(player.pauseVideo).not.toHaveBeenCalled();
        expect(onFailure).not.toHaveBeenCalled();
        expect(controller.isUnmutePending()).toBe(true);
    });

    it('retries blocked unmuting until it succeeds, then stops retrying', () => {
        const { controller, player } = setup();
        player.isMuted.mockReturnValue(true);
        controller.setMuted(false);
        expect(controller.isUnmutePending()).toBe(true);
        controller.retryUnmute();
        expect(player.unMute).toHaveBeenCalledTimes(2);
        expect(controller.isUnmutePending()).toBe(true);

        player.isMuted.mockReturnValue(false);
        controller.retryUnmute();
        expect(controller.isUnmutePending()).toBe(false);
        controller.retryUnmute();
        expect(player.unMute).toHaveBeenCalledTimes(3);
    });

    it('retries a blocked unmute on the first PLAYING state only', () => {
        const { controller, player } = setup({ ready: false });
        player.isMuted.mockReturnValue(true);
        controller.setMuted(false);
        controller.onReady(player);
        controller.onStateChange(3);
        expect(player.unMute).toHaveBeenCalledOnce();
        controller.onStateChange(YT_STATE.PLAYING);
        expect(player.unMute).toHaveBeenCalledTimes(2);
        controller.onStateChange(YT_STATE.PLAYING);
        expect(player.unMute).toHaveBeenCalledTimes(2);
    });

    it('applies mute changes to a ready player and cancels the pending retry when muted', () => {
        const { controller, player } = setup();
        player.isMuted.mockReturnValue(true);
        controller.setMuted(false);
        expect(player.unMute).toHaveBeenCalledOnce();
        expect(controller.isUnmutePending()).toBe(true);
        controller.setMuted(true);
        expect(player.mute).toHaveBeenCalledTimes(2);
        expect(controller.isUnmutePending()).toBe(false);
        controller.retryUnmute();
        controller.onStateChange(YT_STATE.PLAYING);
        expect(player.unMute).toHaveBeenCalledOnce();
    });

    it.each(['failure', 'disposal'])('reports each live PLAYING state but none after %s', (end) => {
        const onPlaying = vi.fn();
        const { controller, player } = setup({ onPlaying });
        controller.onStateChange(3);
        controller.onStateChange(YT_STATE.ENDED);
        expect(onPlaying).not.toHaveBeenCalled();
        controller.onStateChange(YT_STATE.PLAYING);
        controller.onStateChange(YT_STATE.PLAYING);
        expect(onPlaying).toHaveBeenCalledTimes(2);

        if (end === 'failure') {
            player.getPlaylist.mockReturnValue(['a']);
            controller.onError(150);
        } else controller.dispose();
        controller.onStateChange(YT_STATE.PLAYING);
        expect(onPlaying).toHaveBeenCalledTimes(2);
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

        // The controller drives the order itself, so it jumps to the next index explicitly.
        expect(player.playVideoAt).toHaveBeenCalledExactlyOnceWith(2);
        expect(player.nextVideo).not.toHaveBeenCalled();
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
        expect(player.nextVideo).not.toHaveBeenCalled();
        expect(player.playVideoAt).toHaveBeenCalledTimes(2);
    });

    it('starts counting errors again after a successful play', () => {
        const { controller, onFailure, player } = setup();

        for (const code of [2, 5, 100, 101, 150]) {
            controller.onError(code);
            controller.onStateChange(YT_STATE.PLAYING);
        }

        expect(player.nextVideo).not.toHaveBeenCalled();
        expect(player.playVideoAt).toHaveBeenCalledTimes(5);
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
