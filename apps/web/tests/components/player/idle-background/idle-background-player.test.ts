// @vitest-environment happy-dom
import { ok } from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import { act, createElement as h, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useShallow } from 'zustand/react/shallow';

import { IdleBackgroundPlayer, useIdleBackground, type IdleSource } from '@/components/player/idle-background';
import { YT_STATE, type IdlePlayerLike } from '@/components/player/idle-background/idle-playlist-controller';
import { IDLE_SOUND_STORAGE_KEY, resetIdleSoundForTests } from '@/components/player/idle-background/idle-sound';
import { selectIdleBackgroundSettings } from '@/components/player/idle-background/use-idle-background';
import { useYouTubeStore } from '@/store/youtubeStore';
import { createTestPersistedRoom } from '../../../../../../packages/room/tests/fixtures/room';

type YouTubeProps = {
    opts?: unknown;
    videoId?: string;
    onReady?: (event: { target: IdlePlayerLike }) => void;
    onStateChange?: (event: { target: IdlePlayerLike; data: number }) => void;
    onError?: (event: { target: IdlePlayerLike; data: number }) => void;
};

const youtube = vi.hoisted((): { props?: YouTubeProps } => ({}));

vi.mock('@/components/player/idle-background/idle-source-client', () => ({
    loadIdleSource: async () => playlist,
}));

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

function IdleScreen() {
    const settings = useYouTubeStore(useShallow(selectIdleBackgroundSettings));
    const background = useIdleBackground(true, settings);
    if (!background.active) return null;
    return h(Fragment, null,
        h('button', { onClick: background.toggleMuted }),
        h(IdleBackgroundPlayer, {
            source: background.source,
            muted: background.muted,
            shuffle: background.shuffle,
            startAtSeconds: background.startAtSeconds,
        }),
    );
}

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
    useYouTubeStore.setState({ room: null });
    window.localStorage.removeItem(IDLE_SOUND_STORAGE_KEY);
    resetIdleSoundForTests();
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

    it('starts muted and retries blocked unmute when a room default grants idle sound', async () => {
        useYouTubeStore.setState({ room: createTestPersistedRoom({ idleBackground: { defaultMuted: false } }) });
        await act(async () => root?.render(h(IdleScreen)));
        expect(youtube.props?.opts).toHaveProperty('playerVars.mute', 1);
        const player = makePlayer();
        player.isMuted.mockReturnValue(true);
        ready(player);
        expect(player.mute).toHaveBeenCalledBefore(player.unMute);
        expect(player.unMute).toHaveBeenCalledOnce();
        player.isMuted.mockReturnValue(false);
        expect(dispatchInput('pointerdown').defaultPrevented).toBe(false);
        expect(player.unMute).toHaveBeenCalledTimes(2);
        expect(window.localStorage.getItem(IDLE_SOUND_STORAGE_KEY)).toBeNull();
    });

    it('remounts the player on a new room source and unmounts the player and toggle when disabled', async () => {
        await act(async () => root?.render(h(IdleScreen)));
        const original = container.querySelector('[data-fake-youtube]');
        expect(original).not.toBeNull();
        const player = ready();
        const override = { playlist: { type: 'videos', videoIds: [firstId] } } satisfies NonNullable<ReturnType<typeof createTestPersistedRoom>['idleBackground']>;
        const room = createTestPersistedRoom({ idleBackground: override });
        act(() => useYouTubeStore.setState({ room }));
        expect(original?.isConnected).toBe(false);
        expect(youtube.props?.videoId).toBe(firstId);
        expect(player.stopVideo).toHaveBeenCalledOnce();

        act(() => useYouTubeStore.setState({ room: { ...room, idleBackground: { ...override, enabled: false } } }));
        expect(container.querySelector('[data-fake-youtube]')).toBeNull();
        expect(container.querySelector('button')).toBeNull();
        await act(async () => useYouTubeStore.setState({ room }));
        expect(container.querySelector('[data-fake-youtube]')).not.toBeNull();
        expect(container.querySelector('button')).not.toBeNull();
    });

    it('keeps room idle updates and the device toggle isolated from song settings', async () => {
        const songStorageKey = 'youtube-storage';
        const storage = window.localStorage;
        const originalSongSettings = useYouTubeStore.getState();
        const originalSongStorage = storage.getItem(songStorageKey);
        const setItem = vi.fn((key: string, value: string) => storage.setItem(key, value));
        // The existing store regenerates the cold snapshot's lastActivity on each room update.
        vi.spyOn(Date, 'now').mockReturnValue(Date.now());

        try {
            originalSongSettings.setVolume(37);
            const room = createTestPersistedRoom({ idleBackground: { defaultMuted: false } });
            useYouTubeStore.setState({ room, currentTab: 'search' });
            const songSettings = useYouTubeStore.getState();
            const songStorage = storage.getItem(songStorageKey);
            expect(songStorage).not.toBeNull();
            vi.stubGlobal('localStorage', { getItem: storage.getItem.bind(storage), setItem });

            await act(async () => root?.render(h(IdleScreen)));
            const player = ready();
            expect(player.unMute).toHaveBeenCalledOnce();
            expect(setItem).not.toHaveBeenCalled();
            expect(useYouTubeStore.getState()).toBe(songSettings);
            expect(storage.getItem(songStorageKey)).toBe(songStorage);

            const updatedRoom = { ...room, idleBackground: { defaultMuted: true, autoHideMinutes: 2 } };
            act(() => {
                useYouTubeStore.setState({ room: updatedRoom });
                // Exclude the store's synchronous persistence of the incoming room update.
                setItem.mockClear();
            });
            expect(useYouTubeStore.getState()).toEqual({ ...songSettings, room: updatedRoom });
            expect(storage.getItem(songStorageKey)).toBe(songStorage);
            expect(player.mute).toHaveBeenCalledTimes(2);
            expect(setItem).not.toHaveBeenCalled();
            act(() => container.querySelector('button')?.click());
            expect(player.unMute).toHaveBeenCalledTimes(2);
            expect(setItem).toHaveBeenCalledExactlyOnceWith(IDLE_SOUND_STORAGE_KEY, '0');
            expect(useYouTubeStore.getState()).toEqual({ ...songSettings, room: updatedRoom });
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

describe('room shuffle and start offset reach the player through the host hook', () => {
    function playbackPlayer(index = 0) {
        return {
            ...makePlayer(),
            getPlaylist: vi.fn(() => ['a', 'b', 'c', 'd']),
            getPlaylistIndex: vi.fn(() => index),
            getDuration: vi.fn(() => 120),
            seekTo: vi.fn(),
        };
    }
    function playing(player: ReturnType<typeof playbackPlayer>) {
        act(() => youtube.props?.onStateChange?.({ target: player, data: YT_STATE.PLAYING }));
    }
    async function mountRoom(idleBackground: Record<string, unknown>) {
        act(() => useYouTubeStore.setState({ room: createTestPersistedRoom({ idleBackground }) }));
        await act(async () => root?.render(h(IdleScreen)));
    }

    afterEach(() => {
        vi.spyOn(Math, 'random').mockRestore();
    });

    it('uses the defaults: shuffled order and a 10 second start', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0);
        await mountRoom({});
        const player = playbackPlayer(0);
        ready(player);
        playing(player);
        expect(player.playVideoAt).toHaveBeenCalledExactlyOnceWith(1);
        player.getPlaylistIndex.mockReturnValue(1);
        playing(player);
        expect(player.seekTo).toHaveBeenCalledExactlyOnceWith(10, true);
    });

    it('keeps playlist order when the room turns shuffle off', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0);
        await mountRoom({ shuffle: false });
        const player = playbackPlayer(0);
        ready(player);
        playing(player);
        expect(player.playVideoAt).not.toHaveBeenCalled();
        act(() => youtube.props?.onStateChange?.({ target: player, data: YT_STATE.ENDED }));
        expect(player.playVideoAt).toHaveBeenCalledExactlyOnceWith(1);
    });

    it('starts at the room start offset', async () => {
        await mountRoom({ shuffle: false, startAtSeconds: 30 });
        const player = playbackPlayer(0);
        ready(player);
        playing(player);
        expect(player.seekTo).toHaveBeenCalledExactlyOnceWith(30, true);
    });

    it('never seeks when the room start offset is 0', async () => {
        await mountRoom({ shuffle: false, startAtSeconds: 0 });
        const player = playbackPlayer(0);
        ready(player);
        playing(player);
        expect(player.seekTo).not.toHaveBeenCalled();
    });

    it('applies a changed room offset on remount', async () => {
        await mountRoom({ shuffle: false, startAtSeconds: 0 });
        const first = playbackPlayer(0);
        ready(first);
        playing(first);
        expect(first.seekTo).not.toHaveBeenCalled();
        await mountRoom({ shuffle: false, startAtSeconds: 20 });
        const second = playbackPlayer(0);
        ready(second);
        playing(second);
        expect(second.seekTo).toHaveBeenCalledExactlyOnceWith(20, true);
    });
});

describe('host wiring', () => {
    const pagesDir = new NodeURL('../../../../src/components/pages/', import.meta.url);
    it.each(['tv/tv-player-host.tsx', 'youtube/PlayerColumn.tsx'])(
        'passes the room shuffle and start offset to the idle player in %s',
        (file) => {
            const source = readFileSync(fileURLToPath(new NodeURL(file, pagesDir)), 'utf8');
            expect(source).toContain('shuffle={idleBackground.shuffle}');
            expect(source).toContain('startAtSeconds={idleBackground.startAtSeconds}');
        },
    );

    it('keeps no module-level playback state in the idle-background folder', () => {
        const idleDir = new NodeURL('../../../../src/components/player/idle-background/', import.meta.url);
        expect(readdirSync(idleDir)).not.toContain('idle-playback-options.ts');
    });
});
