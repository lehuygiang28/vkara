import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    applyPlaybackIntent,
    applyPlaybackSeek,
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
