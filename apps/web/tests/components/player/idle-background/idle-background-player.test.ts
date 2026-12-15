// @vitest-environment happy-dom
import { ok } from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import { act, createElement as h, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { IdleBackgroundPlayer, type IdleSource } from '@/components/player/idle-background';
import { YT_STATE, type IdlePlayerLike } from '@/components/player/idle-background/idle-playlist-controller';
import { IDLE_SOUND_STORAGE_KEY, resetIdleSoundForTests, useIdleSound } from '@/components/player/idle-background/idle-sound';
import { useYouTubeStore } from '@/store/youtubeStore';

type YouTubeProps = {
    opts?: unknown;
    videoId?: string;
    onReady?: (event: { target: IdlePlayerLike }) => void;
    onStateChange?: (event: { target: IdlePlayerLike; data: number }) => void;
    onError?: (event: { target: IdlePlayerLike; data: number }) => void;
};

const youtube = vi.hoisted((): { props?: YouTubeProps } => ({}));

vi.mock('react-youtube', () => ({
    default: (props: YouTubeProps) => {
        youtube.props = props;
        return h('div', { 'data-fake-youtube': '' });
    },
}));

const listId = 'PL_idle-123456789';
const playlist = { type: 'playlist', listId } satisfies IdleSource;
const firstId = 'dQw4w9WgXcQ';
const secondId = 'abc_DEF-123';
const thirdId = '123456789ab';
const localInput = ['keydown', 'pointerdown', 'pointermove', 'touchstart', 'wheel'];

let container: HTMLDivElement;
let root: Root | undefined;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    youtube.props = undefined;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    unmount();
    container.remove();
    window.localStorage.removeItem(IDLE_SOUND_STORAGE_KEY);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

function render(props: Parameters<typeof IdleBackgroundPlayer>[0]) {
    act(() => root?.render(h(IdleBackgroundPlayer, props)));
}

function unmount() {
    act(() => root?.unmount());
    root = undefined;
}

function makePlayer() {
    return {
        mute: vi.fn(),
        unMute: vi.fn(),
        isMuted: vi.fn(() => false),
        stopVideo: vi.fn(),
        playVideoAt: vi.fn(),
        nextVideo: vi.fn(),
        getPlaylist: vi.fn(() => ['a', 'b']),
        getPlaylistIndex: vi.fn(() => 0),
    } satisfies IdlePlayerLike;
}

function ready(player = makePlayer()) {
    const onReady = youtube.props?.onReady;
    ok(onReady, 'Expected the YouTube ready handler');
    act(() => onReady({ target: player }));
    return player;
}

function dispatchInput(type: string) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    act(() => { container.dispatchEvent(event); });
    return event;
}

function captureOption(options: boolean | EventListenerOptions | undefined) {
    return options === true || (typeof options === 'object' && options.capture === true);
}

describe('IdleBackgroundPlayer', () => {
    const invalidSources: { source: IdleSource | null | undefined }[] = [
        { source: null },
        { source: undefined },
        { source: { type: 'playlist', listId: 'short' } },
        { source: { type: 'videos', videoIds: ['bad'] } },
    ];

    it.each(invalidSources)('renders nothing for $source', ({ source }) => {
        render({ source });

        expect(container.innerHTML).toBe('');
        expect(youtube.props).toBeUndefined();
    });

    it('loads a muted autoplay playlist on the privacy-enhanced host without a video ID', () => {
        render({ source: playlist });

        expect(youtube.props?.opts).toEqual({
            width: '100%',
            height: '100%',
            host: 'https://www.youtube-nocookie.com',
            playerVars: {
                listType: 'playlist',
                list: listId,
                autoplay: 1,
                mute: 1,
                controls: 0,
                disablekb: 1,
                playsinline: 1,
                loop: 1,
                modestbranding: 1,
                rel: 0,
                iv_load_policy: 3,
                fs: 0,
                origin: window.location.origin,
            },
        });
        expect(youtube.props).not.toHaveProperty('videoId');
    });

    it.each([
        { videoIds: [firstId, secondId, thirdId], queuedIds: `${secondId},${thirdId}` },
        { videoIds: [firstId], queuedIds: firstId },
    ])('loads and loops the video IDs $videoIds', ({ videoIds, queuedIds }) => {
        render({ source: { type: 'videos', videoIds } });

        expect(youtube.props).toMatchObject({
            videoId: firstId,
            opts: {
                playerVars: {
                    playlist: queuedIds,
                    autoplay: 1,
                    mute: 1,
                    controls: 0,
                    disablekb: 1,
                    playsinline: 1,
                    loop: 1,
                    modestbranding: 1,
                    rel: 0,
                    iv_load_policy: 3,
                    fs: 0,
                    origin: window.location.origin,
                },
            },
        });
        expect(youtube.props?.opts).not.toHaveProperty('playerVars.listType');
        expect(youtube.props?.opts).not.toHaveProperty('playerVars.list');
    });

    it('renders an inert, full-size background with a dim overlay beside the embed wrapper', () => {
        render({ source: playlist, className: 'idle-test-class' });

        const background = container.firstElementChild;
        expect(background).not.toBeNull();
        ok(background);
        expect(background.getAttribute('data-testid')).toBe('idle-background-player');
        expect(background.getAttribute('aria-hidden')).toBe('true');
        expect(background.hasAttribute('inert')).toBe(true);
        expect([...background.classList]).toEqual(
            expect.arrayContaining([
                'pointer-events-none',
                'absolute',
                'inset-0',
                'overflow-hidden',
                'idle-test-class',
            ]),
        );
        const overlay = [...background.children].find((child) =>
            child.classList.contains('bg-black/60'),
        );
        ok(overlay, 'Expected a dim overlay');
        expect([...overlay.classList]).toEqual(expect.arrayContaining(['absolute', 'inset-0']));
        expect(
            [...background.children].some(
                (child) => child !== overlay && child.querySelector('[data-fake-youtube]'),
            ),
        ).toBe(true);
    });

    it('renders nothing and reports failure once after every playlist item errors', () => {
        const onFailure = vi.fn();
        render({ source: playlist, onFailure });
        const { onReady, onError } = youtube.props ?? {};
        expect(youtube.props).toEqual(expect.objectContaining({
            onReady: expect.any(Function),
            onError: expect.any(Function),
        }));
        ok(onReady && onError, 'Expected ready and error handlers on the YouTube embed');
        const player = makePlayer();
        act(() => onReady({ target: player }));
        expect(player.mute).toHaveBeenCalledOnce();

        act(() => onError({ target: player, data: 100 }));
        expect(container.querySelector('[data-fake-youtube]')).not.toBeNull();
        expect(onFailure).not.toHaveBeenCalled();

        player.getPlaylistIndex.mockReturnValue(1);
        act(() => onError({ target: player, data: 150 }));
        expect(container.innerHTML).toBe('');
        act(() => onError({ target: player, data: 101 }));
        expect(onFailure).toHaveBeenCalledOnce();
    });

    it('stops the player on unmount', () => {
        render({ source: playlist });
        const onReady = youtube.props?.onReady;
        expect(onReady).toEqual(expect.any(Function));
        ok(onReady, 'Expected a ready handler on the YouTube embed');
        const player = makePlayer();
        act(() => onReady({ target: player }));

        unmount();

        expect(player.stopVideo).toHaveBeenCalledOnce();
    });

    it('starts muted by default and applies changes to the same ready player', () => {
        render({ source: playlist });
        const player = ready();
        expect(player.mute).toHaveBeenCalledOnce();
        expect(player.unMute).not.toHaveBeenCalled();

        render({ source: playlist, muted: false });
        expect(player.unMute).toHaveBeenCalledOnce();
        render({ source: playlist, muted: true });
        expect(player.mute).toHaveBeenCalledTimes(2);
        expect(player.stopVideo).not.toHaveBeenCalled();
    });

    it('keeps muted autoplay and applies an unmuted prop after the initial mute on ready', () => {
        render({ source: playlist, muted: false });
        expect(youtube.props?.opts).toHaveProperty('playerVars.mute', 1);
        const player = ready();
        expect(player.mute).toHaveBeenCalledOnce();
        expect(player.unMute).toHaveBeenCalledOnce();
        expect(player.mute).toHaveBeenCalledBefore(player.unMute);
    });

    it.each(localInput)('retries a blocked unmute on %s without swallowing input or rewriting the preference', (type) => {
        window.localStorage.setItem(IDLE_SOUND_STORAGE_KEY, '0');
        const writePreference = vi.spyOn(window.localStorage, 'setItem');
        const received = vi.fn();
        container.addEventListener(type, received);
        render({ source: playlist, muted: false });
        const player = makePlayer();
        player.isMuted.mockReturnValue(true);
        ready(player);

        const event = dispatchInput(type);
        expect(event.defaultPrevented).toBe(false);
        expect(received).toHaveBeenCalledExactlyOnceWith(event);
        expect(player.unMute).toHaveBeenCalledTimes(2);
        expect(window.localStorage.getItem(IDLE_SOUND_STORAGE_KEY)).toBe('0');

        dispatchInput(type);
        expect(player.unMute).toHaveBeenCalledTimes(3);
        expect(writePreference).not.toHaveBeenCalled();
    });

    it.each(['successful retry', 'unmount'])('removes every passive capture retry listener on %s', (reason) => {
        const add = vi.spyOn(window, 'addEventListener');
        const remove = vi.spyOn(window, 'removeEventListener');
        render({ source: playlist, muted: false });
        const player = makePlayer();
        player.isMuted.mockReturnValue(true);
        ready(player);
        if (reason === 'unmount') unmount();
        else {
            player.isMuted.mockReturnValue(false);
            dispatchInput('keydown');
        }

        for (const type of localInput) {
            const registration = add.mock.calls.find(([event, , options]) =>
                event === type && typeof options === 'object' && options.capture && options.passive,
            );
            expect(registration, type).toBeDefined();
            expect(remove.mock.calls.some(([event, listener, options]) =>
                event === type && listener === registration?.[1] && captureOption(options),
            ), type).toBe(true);
            dispatchInput(type);
        }
        expect(player.unMute).toHaveBeenCalledTimes(reason === 'unmount' ? 1 : 2);
    });

    it('forwards PLAYING from the embed to the latest callback', () => {
        const original = vi.fn();
        const onPlaying = vi.fn();
        render({ source: playlist, onPlaying: original });
        const player = ready();
        render({ source: playlist, onPlaying });
        act(() => youtube.props?.onStateChange?.({ target: player, data: YT_STATE.PLAYING }));
        expect(original).not.toHaveBeenCalled();
        expect(onPlaying).toHaveBeenCalledOnce();
    });

    it('keeps an idle toggle and an idle player room default isolated from song settings', () => {
        const songStorageKey = 'youtube-storage';
        const storage = window.localStorage;
        const originalSongSettings = useYouTubeStore.getState();
        const originalSongStorage = storage.getItem(songStorageKey);
        const setItem = vi.fn((key: string, value: string) => storage.setItem(key, value));

        function IdleScreen({ defaultMuted }: { defaultMuted?: boolean }) {
            const { muted, toggle } = useIdleSound();
            return h(Fragment, null,
                h('button', { onClick: toggle }),
                h(IdleBackgroundPlayer, { source: playlist, muted: defaultMuted ?? muted }),
            );
        }

        try {
            originalSongSettings.setVolume(37);
            const songSettings = useYouTubeStore.getState();
            const songStorage = storage.getItem(songStorageKey);
            expect(songStorage).not.toBeNull();
            vi.stubGlobal('localStorage', { getItem: storage.getItem.bind(storage), setItem });

            act(() => root?.render(h(IdleScreen, { defaultMuted: false })));
            const player = ready();
            expect(player.unMute).toHaveBeenCalledOnce();
            expect(setItem).not.toHaveBeenCalled();
            expect(useYouTubeStore.getState()).toBe(songSettings);
            expect(storage.getItem(songStorageKey)).toBe(songStorage);

            act(() => root?.render(h(IdleScreen)));
            act(() => container.querySelector('button')?.click());
            expect(player.unMute).toHaveBeenCalledTimes(2);
            expect(setItem).toHaveBeenCalledExactlyOnceWith(IDLE_SOUND_STORAGE_KEY, '0');
            expect(useYouTubeStore.getState()).toBe(songSettings);
            expect(useYouTubeStore.getState().volume).toBe(37);
            expect(storage.getItem(songStorageKey)).toBe(songStorage);
        } finally {
            unmount();
            resetIdleSoundForTests();
            vi.unstubAllGlobals();
            useYouTubeStore.setState(originalSongSettings, true);
            if (originalSongStorage === null) storage.removeItem(songStorageKey);
            else storage.setItem(songStorageKey, originalSongStorage);
        }
    });

    const idleDir = new NodeURL('../../../../src/components/player/idle-background/', import.meta.url);
    it.each(readdirSync(idleDir).filter((file) => /\.tsx?$/.test(file)))(
        'keeps %s free of shared player state and backdrop effects, with unmuting confined to the controller',
        (file) => {
            const sourceUrl = new NodeURL(file, idleDir);
            const source = readFileSync(fileURLToPath(sourceUrl), 'utf8');

            for (const forbidden of [
                'youtubeStore',
                'backdrop-filter',
                'backdrop-blur',
                ...(file === 'idle-playlist-controller.ts' ? [] : ['unMute', 'unmute(']),
            ]) {
                expect(source).not.toContain(forbidden);
            }
        },
    );
});
