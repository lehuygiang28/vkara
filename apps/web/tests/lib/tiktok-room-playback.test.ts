import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    const map = new Map<string, string>();
    vi.stubGlobal('localStorage', {
        get length() {
            return map.size;
        },
        clear: () => map.clear(),
        getItem: (key: string) => map.get(key) ?? null,
        key: (index: number) => [...map.keys()][index] ?? null,
        removeItem: (key: string) => {
            map.delete(key);
        },
        setItem: (key: string, value: string) => {
            map.set(key, value);
        },
    });
});

import {
    broadcastTikTokPauseToRoom,
    clearPendingTikTokVisibilityResumeForTests,
    clearTikTokBackgroundResumeIntent,
    getTikTokBackgroundResumeVideoIdForTests,
    rejectTikTokPlayWhileHidden,
    resumeTikTokAfterBackgroundIfNeeded,
    subscribeTikTokVisibilityPlayback,
} from '@/lib/tiktok-room-playback';
import {
    handleTikTokPlayerMessage,
    registerTikTokIframe,
    resetTikTokPlaybackStateForTests,
} from '@/lib/tiktok-playback-sync';
import { useYouTubeStore } from '@/store/youtubeStore';
import { createTestPersistedRoom } from '../../../../packages/room/tests/fixtures/room';

const samplePlayingNow = {
    id: 'vid-1',
    title: 'Mix',
    duration: 180,
    duration_formatted: '03:00',
    type: 'video' as const,
    uploadedAt: '',
    url: 'https://www.tiktok.com/@u/video/vid-1',
    views: 0,
    channels: [],
    thumbnails: [],
    source: 'tiktok' as const,
};

describe('rejectTikTokPlayWhileHidden', () => {
    afterEach(() => {
        resetTikTokPlaybackStateForTests();
        clearTikTokBackgroundResumeIntent();
        clearPendingTikTokVisibilityResumeForTests();
        useYouTubeStore.setState({ room: null });
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('returns false when hidden but the room is already paused', () => {
        vi.stubGlobal('document', { visibilityState: 'hidden' });
        const send = vi.fn();
        useYouTubeStore.setState({
            room: createTestPersistedRoom({
                isPlaying: false,
                playingNow: samplePlayingNow,
            }),
        });

        expect(
            rejectTikTokPlayWhileHidden({
                videoId: 'vid-1',
                ensureConnectedAndSend: send,
            }),
        ).toBe(false);
        expect(send).not.toHaveBeenCalled();
    });

    it('returns false when the player page is visible', () => {
        vi.stubGlobal('document', { visibilityState: 'visible' });
        const send = vi.fn();

        useYouTubeStore.setState({
            room: createTestPersistedRoom({
                isPlaying: true,
                currentTime: 12,
                playingNow: samplePlayingNow,
            }),
        });

        expect(
            rejectTikTokPlayWhileHidden({
                videoId: 'vid-1',
                ensureConnectedAndSend: send,
            }),
        ).toBe(false);
        expect(send).not.toHaveBeenCalled();
    });

    it('broadcasts pause when play was requested while the tab is hidden', () => {
        vi.stubGlobal('document', { visibilityState: 'hidden' });
        const send = vi.fn();

        handleTikTokPlayerMessage({
            type: 'onCurrentTime',
            value: { currentTime: 30, duration: 180 },
            'x-tiktok-player': true,
        });

        useYouTubeStore.setState({
            room: createTestPersistedRoom({
                isPlaying: true,
                currentTime: 12,
                playingNow: samplePlayingNow,
            }),
        });

        expect(
            rejectTikTokPlayWhileHidden({
                videoId: 'vid-1',
                ensureConnectedAndSend: send,
            }),
        ).toBe(true);

        expect(useYouTubeStore.getState().room?.isPlaying).toBe(false);
        expect(useYouTubeStore.getState().room?.currentTime).toBe(30);
        expect(send).toHaveBeenCalledTimes(2);
        expect(send).toHaveBeenNthCalledWith(1, {
            type: 'syncPlaybackPosition',
            time: 30,
            videoId: 'vid-1',
            force: true,
            observation: { playbackEpoch: 0, revision: 0 },
        });
        expect(send).toHaveBeenNthCalledWith(2, { type: 'pause', observation: { playbackEpoch: 0, revision: 0 } });
        expect(getTikTokBackgroundResumeVideoIdForTests()).toBe('vid-1');
    });
});

describe('broadcastTikTokPauseToRoom', () => {
    afterEach(() => {
        clearTikTokBackgroundResumeIntent();
        clearPendingTikTokVisibilityResumeForTests();
        useYouTubeStore.setState({ room: null });
    });

    it('returns early without broadcasting when the room is already paused', () => {
        const send = vi.fn();
        useYouTubeStore.setState({
            room: createTestPersistedRoom({
                isPlaying: false,
                currentTime: 3,
                playingNow: samplePlayingNow,
            }),
        });

        const seconds = broadcastTikTokPauseToRoom({
            videoId: 'vid-1',
            ensureConnectedAndSend: send,
            anchorSeconds: 3,
            resumeWhenVisible: true,
        });

        expect(seconds).toBe(3);
        expect(send).not.toHaveBeenCalled();
        expect(getTikTokBackgroundResumeVideoIdForTests()).toBe('vid-1');
    });

    it('updates room state and sends sync + pause', () => {
        const send = vi.fn();
        useYouTubeStore.setState({
            room: createTestPersistedRoom({
                isPlaying: true,
                currentTime: 0,
                playingNow: samplePlayingNow,
            }),
        });

        const seconds = broadcastTikTokPauseToRoom({
            videoId: 'vid-1',
            ensureConnectedAndSend: send,
            anchorSeconds: 42,
        });

        expect(seconds).toBe(42);
        expect(useYouTubeStore.getState().room?.isPlaying).toBe(false);
        expect(useYouTubeStore.getState().room?.currentTime).toBe(42);
    });

    it('marks background resume when resumeWhenVisible is set', () => {
        const send = vi.fn();
        useYouTubeStore.setState({
            room: createTestPersistedRoom({
                isPlaying: true,
                currentTime: 0,
                playingNow: samplePlayingNow,
            }),
        });

        broadcastTikTokPauseToRoom({
            videoId: 'vid-1',
            ensureConnectedAndSend: send,
            anchorSeconds: 10,
            resumeWhenVisible: true,
        });

        expect(getTikTokBackgroundResumeVideoIdForTests()).toBe('vid-1');
    });
});

describe('resumeTikTokAfterBackgroundIfNeeded', () => {
    afterEach(() => {
        resetTikTokPlaybackStateForTests();
        clearTikTokBackgroundResumeIntent();
        clearPendingTikTokVisibilityResumeForTests();
        useYouTubeStore.setState({ room: null });
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('does not schedule resume while the player page is hidden', () => {
        vi.useFakeTimers();
        vi.stubGlobal('document', { visibilityState: 'hidden' });
        const send = vi.fn();
        useYouTubeStore.setState({
            room: createTestPersistedRoom({
                playingNow: samplePlayingNow,
                isPlaying: true,
            }),
        });
        broadcastTikTokPauseToRoom({
            videoId: 'vid-1',
            ensureConnectedAndSend: send,
            resumeWhenVisible: true,
        });
        send.mockClear();

        expect(
            resumeTikTokAfterBackgroundIfNeeded({
                videoId: 'vid-1',
                ensureConnectedAndSend: send,
            }),
        ).toBe(false);

        vi.advanceTimersByTime(500);
        expect(send).not.toHaveBeenCalled();
        expect(useYouTubeStore.getState().room?.isPlaying).toBe(false);
    });

    it('does not bind browser events during server rendering', () => {
        vi.stubGlobal('document', undefined);
        const send = vi.fn();
        const unsubscribe = subscribeTikTokVisibilityPlayback({
            videoId: samplePlayingNow.id,
            ensureConnectedAndSend: send,
        });
        unsubscribe();
        expect(send).not.toHaveBeenCalled();
    });

    it('resumes the same iframe without seeking to a stale room anchor', () => {
        vi.useFakeTimers();
        vi.stubGlobal('document', { visibilityState: 'visible' });
        vi.stubGlobal('window', { setTimeout: vi.fn((fn: () => void) => fn()) });
        const postMessage = vi.fn();
        registerTikTokIframe({
            contentWindow: { postMessage },
        } as unknown as HTMLIFrameElement);
        handleTikTokPlayerMessage({ type: 'onPlayerReady', 'x-tiktok-player': true });
        handleTikTokPlayerMessage({ type: 'onStateChange', value: 2, 'x-tiktok-player': true });
        handleTikTokPlayerMessage({
            type: 'onCurrentTime',
            value: { currentTime: 14 },
            'x-tiktok-player': true,
        });

        const send = vi.fn();
        useYouTubeStore.setState({
            room: createTestPersistedRoom({
                isPlaying: false,
                currentTime: 10,
                playingNow: samplePlayingNow,
            }),
        });

        broadcastTikTokPauseToRoom({
            videoId: 'vid-1',
            ensureConnectedAndSend: send,
            anchorSeconds: 10,
            resumeWhenVisible: true,
        });
        send.mockClear();
        postMessage.mockClear();

        expect(
            resumeTikTokAfterBackgroundIfNeeded({
                videoId: 'vid-1',
                ensureConnectedAndSend: send,
            }),
        ).toBe(true);

        expect(postMessage).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();

        vi.advanceTimersByTime(150);

        expect(getTikTokBackgroundResumeVideoIdForTests()).toBeNull();
        expect(useYouTubeStore.getState().room?.isPlaying).toBe(true);
        expect(send).toHaveBeenCalledWith({ type: 'play' });
        expect(postMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ type: 'seekTo' }),
            expect.anything(),
        );
        expect(postMessage).toHaveBeenCalledWith({ type: 'play', 'x-tiktok-player': true }, '*');
    });

    it('does not resume after a manual pause (no background flag)', () => {
        vi.useFakeTimers();
        vi.stubGlobal('document', { visibilityState: 'visible' });
        const send = vi.fn();
        useYouTubeStore.setState({
            room: createTestPersistedRoom({ playingNow: samplePlayingNow, isPlaying: false }),
        });

        expect(
            resumeTikTokAfterBackgroundIfNeeded({
                videoId: 'vid-1',
                ensureConnectedAndSend: send,
            }),
        ).toBe(false);
        vi.advanceTimersByTime(200);
        expect(send).not.toHaveBeenCalled();
    });

    it('skips duplicate pause broadcasts but keeps background resume intent', () => {
        const send = vi.fn();
        useYouTubeStore.setState({
            room: createTestPersistedRoom({
                isPlaying: false,
                currentTime: 10,
                playingNow: samplePlayingNow,
            }),
        });

        broadcastTikTokPauseToRoom({
            videoId: 'vid-1',
            ensureConnectedAndSend: send,
            anchorSeconds: 12,
            resumeWhenVisible: true,
        });

        expect(send).not.toHaveBeenCalled();
        expect(getTikTokBackgroundResumeVideoIdForTests()).toBe('vid-1');
    });

    it('coalesces pageshow and visibility events, cancelling resume when hidden or unsubscribed', () => {
        vi.useFakeTimers();
        const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
        const win = new EventTarget();
        vi.stubGlobal('document', doc);
        vi.stubGlobal('window', win);
        const send = vi.fn();
        const options = { videoId: samplePlayingNow.id, ensureConnectedAndSend: send };
        const setVisibility = (visibilityState: string) => {
            doc.visibilityState = visibilityState;
            doc.dispatchEvent(new Event('visibilitychange'));
        };
        useYouTubeStore.setState({
            room: createTestPersistedRoom({
                playingNow: samplePlayingNow,
                isPlaying: true,
                currentTime: 10,
            }),
        });
        expect(rejectTikTokPlayWhileHidden(options)).toBe(true);
        expect(rejectTikTokPlayWhileHidden(options)).toBe(false);
        expect(resumeTikTokAfterBackgroundIfNeeded(options)).toBe(false);
        send.mockClear();

        const unsubscribe = subscribeTikTokVisibilityPlayback(options);
        try {
            setVisibility('visible');
            vi.advanceTimersByTime(100);
            setVisibility('hidden');
            vi.advanceTimersByTime(150);
            expect(send).not.toHaveBeenCalled();

            setVisibility('visible');
            vi.advanceTimersByTime(100);
            win.dispatchEvent(new Event('pageshow'));
            vi.advanceTimersByTime(50);
            expect(send).not.toHaveBeenCalled();
            vi.advanceTimersByTime(100);
            expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'play' });

            broadcastTikTokPauseToRoom({ ...options, anchorSeconds: 12, resumeWhenVisible: true });
            send.mockClear();
            win.dispatchEvent(new Event('pageshow'));
        } finally {
            unsubscribe();
        }

        setVisibility('visible');
        win.dispatchEvent(new Event('pageshow'));
        vi.advanceTimersByTime(150);
        expect(send).not.toHaveBeenCalled();
    });

    it('recovers paused embed drift only if the same room song is still playing when the timer fires', () => {
        vi.useFakeTimers();
        const doc = { visibilityState: 'visible' };
        vi.stubGlobal('document', doc);
        const send = vi.fn();
        const options = { videoId: samplePlayingNow.id, ensureConnectedAndSend: send };
        const setSong = (id: string) =>
            useYouTubeStore.setState({
                room: createTestPersistedRoom({
                    playingNow: { ...samplePlayingNow, id },
                    isPlaying: true,
                    currentTime: 10,
                }),
            });
        const playerState = (value: number) =>
            handleTikTokPlayerMessage({ type: 'onStateChange', value, 'x-tiktok-player': true });
        setSong(samplePlayingNow.id);
        playerState(1);
        expect(resumeTikTokAfterBackgroundIfNeeded(options)).toBe(false);

        playerState(2);
        expect(resumeTikTokAfterBackgroundIfNeeded(options)).toBe(true);
        setSong('replacement');
        vi.advanceTimersByTime(150);
        expect(send).not.toHaveBeenCalled();

        setSong(samplePlayingNow.id);
        expect(resumeTikTokAfterBackgroundIfNeeded(options)).toBe(true);
        playerState(1);
        vi.advanceTimersByTime(150);
        expect(send).not.toHaveBeenCalled();

        playerState(2);
        expect(resumeTikTokAfterBackgroundIfNeeded(options)).toBe(true);
        doc.visibilityState = 'hidden';
        vi.advanceTimersByTime(150);
        expect(send).not.toHaveBeenCalled();

        doc.visibilityState = 'visible';
        expect(resumeTikTokAfterBackgroundIfNeeded(options)).toBe(true);
        vi.advanceTimersByTime(150);
        expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'play' });
        expect(useYouTubeStore.getState().room?.currentTime).toBe(10);
    });
});
