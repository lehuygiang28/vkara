import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    applyPlaybackIntent,
    applyPlaybackSeek,
    applyPlaybackVolume,
    bootstrapActivePlayback,
    readPlaybackPositionSeconds,
    syncTikTokPhotoIndex,
    type ActivePlaybackContext,
} from '@/lib/active-playback';
import {
    handleTikTokPlayerMessage,
    registerTikTokIframe,
    resetTikTokPlaybackStateForTests,
} from '@/lib/tiktok-playback-sync';

const video = { source: 'youtube' as const, url: 'https://www.youtube.com/watch?v=vid' };

afterEach(() => {
    resetTikTokPlaybackStateForTests();
    vi.unstubAllGlobals();
});

it('routes seek and pause to the active TikTok iframe, but does not start it while hidden', () => {
    const postMessage = vi.fn();
    registerTikTokIframe({ contentWindow: { postMessage } } as unknown as HTMLIFrameElement);
    handleTikTokPlayerMessage({ type: 'onPlayerReady', 'x-tiktok-player': true });
    vi.stubGlobal('document', { visibilityState: 'hidden' });
    const context = {
        video: { source: 'tiktok', url: 'https://www.tiktok.com/@singer/video/123' },
        youtubePlayer: null,
    } satisfies ActivePlaybackContext;

    applyPlaybackIntent({ ...context, isPlaying: true });
    expect(postMessage).not.toHaveBeenCalled();
    applyPlaybackSeek({ ...context, seconds: 23.4 });
    bootstrapActivePlayback({ ...context, roomVolume: 0, roomIsPlaying: false });
    expect(postMessage).toHaveBeenCalledWith(
        { type: 'seekTo', value: 23.4, 'x-tiktok-player': true },
        '*',
    );
    expect(postMessage).toHaveBeenCalledWith({ type: 'pause', 'x-tiktok-player': true }, '*');
    expect(postMessage).not.toHaveBeenCalledWith({ type: 'play', 'x-tiktok-player': true }, '*');
});

it('keeps the TikTok carousel untouched by YouTube room updates and duplicate slides', () => {
    const postMessage = vi.fn();
    registerTikTokIframe({ contentWindow: { postMessage } } as unknown as HTMLIFrameElement);
    handleTikTokPlayerMessage({ type: 'onPlayerReady', 'x-tiktok-player': true });
    handleTikTokPlayerMessage({ type: 'onImageChange', value: 1, 'x-tiktok-player': true });
    const photo = { source: 'tiktok', url: 'https://www.tiktok.com/@singer/photo/123' } as const;

    syncTikTokPhotoIndex({ video, index: 3 });
    syncTikTokPhotoIndex({ video: photo, index: 1 });
    expect(postMessage).not.toHaveBeenCalled();
    syncTikTokPhotoIndex({ video: photo, index: 3 });
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(
        { type: 'navigateTo', value: 3, 'x-tiktok-player': true },
        '*',
    );
});

it('drives YouTube play intent and volume when a usable player is present', () => {
    vi.stubGlobal('YT', {
        PlayerState: { PLAYING: 1, PAUSED: 2, BUFFERING: 3, ENDED: 0, CUED: 5 },
    });
    let playerState = 2;
    const playVideo = vi.fn(() => {
        playerState = 1;
    });
    const pauseVideo = vi.fn(() => {
        playerState = 2;
    });
    const setVolume = vi.fn();
    const youtubePlayer = {
        getIframe: () => ({}),
        getCurrentTime: () => 0,
        getPlayerState: () => playerState,
        playVideo,
        pauseVideo,
        setVolume,
    } as unknown as YT.Player;
    const context = { video, youtubePlayer } satisfies ActivePlaybackContext;

    applyPlaybackIntent({ ...context, isPlaying: true });
    applyPlaybackVolume({ ...context, volume: 65 });
    applyPlaybackIntent({ ...context, isPlaying: false });

    expect(playVideo).toHaveBeenCalledOnce();
    expect(setVolume).toHaveBeenCalledWith(65);
    expect(pauseVideo).toHaveBeenCalledOnce();
});

it('skips bootstrap when there is no active video', () => {
    const setVolume = vi.fn();
    const playVideo = vi.fn();
    const pauseVideo = vi.fn();
    const youtubePlayer = {
        getIframe: () => ({}),
        setVolume,
        playVideo,
        pauseVideo,
    } as unknown as YT.Player;

    bootstrapActivePlayback({
        video: null,
        youtubePlayer,
        roomVolume: 80,
        roomIsPlaying: true,
    });

    expect(setVolume).toHaveBeenCalledWith(80);
    expect(playVideo).not.toHaveBeenCalled();
    expect(pauseVideo).not.toHaveBeenCalled();
});

it('ignores volume updates when no embed can receive them', () => {
    expect(() =>
        applyPlaybackVolume({ video, youtubePlayer: null, volume: 10 }),
    ).not.toThrow();
});

it('returns null for TikTok position when the embed is not ready', () => {
    expect(
        readPlaybackPositionSeconds({
            video: { source: 'tiktok', url: 'https://www.tiktok.com/@u/video/1' },
            youtubePlayer: null,
            roomIsPlaying: false,
            roomCurrentTime: 0,
        }),
    ).toBeNull();
});

describe('readPlaybackPositionSeconds', () => {
    it('floors the time reported by a usable player', () => {
        const youtubePlayer = {
            getCurrentTime: () => 4.8,
        } as unknown as YT.Player;

        expect(
            readPlaybackPositionSeconds({
                video,
                youtubePlayer,
                roomIsPlaying: false,
                roomCurrentTime: 1,
            }),
        ).toBe(4);
    });

    it('uses the room time when the player iframe is gone', () => {
        const youtubePlayer = {
            getIframe() {
                throw new Error('detached');
            },
            getCurrentTime() {
                throw new Error('detached');
            },
        } as unknown as YT.Player;

        expect(
            readPlaybackPositionSeconds({
                video,
                youtubePlayer,
                roomIsPlaying: true,
                roomCurrentTime: 12,
            }),
        ).toBe(12);
    });
});
