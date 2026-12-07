// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
    destroy,
    getCurrentFocusKey,
    setFocus,
} from '@noriginmedia/norigin-spatial-navigation-core';
import {
    normalizePersistedRoom,
    type Participant,
    type RawClientMessage,
    type Room,
} from '@vkara/room';
import type { YouTubeVideo } from '@vkara/youtube';
import type { YouTubeProps } from 'react-youtube';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

import TvPage from '@/components/pages/tv/tv-page';
import { TV_FOCUS_KEYS as keys } from '@/lib/tv-spatial-nav';
import { resetPlaybackSyncForTests } from '@/lib/youtube-playback-sync';
import { NEXT_VIDEO_COUNTDOWN_SECONDS, useCountdownStore } from '@/store/countdownTimersStore';
import { useWebSocketStore } from '@/store/websocketStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const send = vi.fn<(message: RawClientMessage) => void>();
const changeLocale = vi.fn();
const socket = { ensureConnectedAndSend: send };
let embed: YouTubeProps;

vi.mock('@/providers/websocket-provider', () => ({ useWebSocket: () => socket }));
vi.mock('@/locales/client', () => ({
    useCurrentLocale: () => 'en',
    useI18n: () => (key: string) => key,
    useScopedI18n: () => (key: string) => key,
}));
vi.mock('@/hooks/use-change-locale', () => ({ useChangeLocale: () => changeLocale }));
vi.mock('@/hooks/use-tv-route-bootstrap', () => ({ useTvRouteBootstrap: () => {} }));
vi.mock('@/hooks/use-strip-room-query', () => ({ useStripRoomQueryFromUrl: () => {} }));
vi.mock('@/hooks/use-playback-position-sync', () => ({ usePlaybackPositionSync: () => {} }));
vi.mock('@/hooks/use-publish-auto-play-candidate', () => ({
    usePublishAutoPlayCandidate: () => {},
}));
vi.mock('@/components/youtube-thumbnail-image', () => ({
    YouTubeThumbnailImage: ({ alt }: { alt: string }) => h('img', { alt }),
}));
vi.mock('react-qrcode-logo', () => ({ QRCode: () => null }));
vi.mock('react-youtube', () => ({
    default: (props: YouTubeProps) => {
        embed = props;
        return h('div', { 'data-testid': 'youtube-player' });
    },
}));

const current: YouTubeVideo = {
    id: 'first',
    title: 'First song',
    url: 'https://www.youtube.com/watch?v=first',
    type: 'video',
    duration: 100,
    duration_formatted: '1:40',
    uploadedAt: '',
    views: 0,
    channels: [],
    thumbnails: [],
};
const next = { ...current, id: 'second', title: 'Second song' };
const host: Participant = {
    deviceId: 'tv',
    displayName: 'Living room TV',
    role: 'host',
    joinedAt: 1,
    lastSeen: 1,
    connectionIds: ['tv-ws'],
    isTvConnection: true,
    isAgent: false,
};
const guest: Participant = {
    ...host,
    deviceId: 'phone',
    displayName: 'Guest phone',
    role: 'member',
    joinedAt: 2,
    connectionIds: [],
    isTvConnection: false,
};
const room = normalizePersistedRoom({ id: '1234', lastActivity: 1 });
if (!room) throw new Error('Invalid TV room fixture');

let root: Root;
let container: HTMLElement;

beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({
        toFake: [
            'setTimeout',
            'clearTimeout',
            'setInterval',
            'clearInterval',
            'requestAnimationFrame',
            'cancelAnimationFrame',
            'Date',
        ],
    });
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('YT', {
        PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
    });
    useWebSocketStore.setState({
        connectionStatus: 'OPEN',
        connectionEpoch: 1,
        roomSessionEpoch: 1,
        sendMessage: send,
    });
    useYouTubeStore.setState({
        participantId: host.deviceId,
        room: {
            ...room,
            hostDeviceId: host.deviceId,
            participants: { tv: host, phone: guest },
            playingNow: current,
            videoQueue: [next],
            showQRInPlayer: true,
            currentTime: 32,
            volume: 27,
        },
    });
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    // Clear the previous test's leaf without reinitializing the app's spatial-nav singleton.
    setFocus(keys.appRoot);
    container.remove();
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    useWebSocketStore.setState(useWebSocketStore.getInitialState());
    useCountdownStore.getState().reset();
    resetPlaybackSyncForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

afterAll(() => destroy());

async function settle() {
    await act(async () => {
        await vi.dynamicImportSettled();
    });
    act(() => vi.advanceTimersByTime(48));
}

async function mount() {
    await act(async () => root.render(h(TvPage)));
    await settle();
}

function roomUpdate(patch: Partial<Room>) {
    const activeRoom = useYouTubeStore.getState().room;
    if (!activeRoom) throw new Error('Expected an active room');
    act(() =>
        useWebSocketStore.setState({
            lastMessage: { type: 'roomUpdate', room: { ...activeRoom, ...patch } },
        }),
    );
}

function qrButton() {
    return container.querySelector<HTMLButtonElement>(
        'button[aria-label="tvRoomCode 1234. settings"]',
    );
}

function settingsOpen() {
    return Array.from(container.querySelectorAll('h1')).some(
        (heading) => heading.textContent === 'settings',
    );
}

async function remote(keyCode: number, from?: string) {
    await act(async () => {
        // Happy DOM has no layout for spatial navigation between arbitrary siblings.
        if (from) setFocus(from);
        window.dispatchEvent(new KeyboardEvent('keydown', { keyCode, cancelable: true }));
        window.dispatchEvent(new KeyboardEvent('keyup', { keyCode }));
    });
    await settle();
}

function connectPlayer() {
    let state = YT.PlayerState.PAUSED;
    let seconds = 12;
    const iframeApi = {
        getIframe: () => container.querySelector('[data-testid=youtube-player]'),
        getPlayerState: () => state,
        getCurrentTime: () => seconds,
        getDuration: () => 100,
        setVolume: vi.fn(),
        setPlaybackQuality: vi.fn(),
        seekTo: vi.fn((time: number) => {
            seconds = time;
        }),
        playVideo: vi.fn(() => {
            state = YT.PlayerState.PLAYING;
        }),
        pauseVideo: vi.fn(() => {
            state = YT.PlayerState.PAUSED;
        }),
        cueVideoById: vi.fn(),
        loadVideoById: vi.fn(),
    };
    // The test double implements the iframe API that the host uses without loading YouTube.
    const target = iframeApi as unknown as YT.Player;
    act(() => embed.onReady?.({ target, data: undefined }));
    return {
        ...iframeApi,
        updateState(nextState: YT.PlayerState) {
            state = nextState;
            act(() => embed.onStateChange?.({ target, data: nextState }));
        },
        error(data: YT.PlayerError) {
            act(() => embed.onError?.({ target, data }));
        },
    };
}

it('opens settings from the room QR, applies QR and lock updates, and returns focus on Back', async () => {
    await mount();
    const button = qrButton();
    expect(button).not.toBeNull();
    act(() => button?.click());
    await settle();
    expect(settingsOpen()).toBe(true);
    expect(getCurrentFocusKey()).toBe(keys.settingsQrToggle);

    await remote(13);
    expect(container.querySelector('[role=listbox]')?.textContent).toContain('hide');
    expect(getCurrentFocusKey()).toBe(`${keys.settingsQrToggle}_show`);
    await remote(38);
    expect(container.querySelector('[role=listbox]')).toBeNull();
    expect(getCurrentFocusKey()).toBe(keys.settingsQrToggle);
    expect(send).not.toHaveBeenCalled();

    await remote(13);
    await remote(13, `${keys.settingsQrToggle}_hide`);
    expect(send).toHaveBeenLastCalledWith({ type: 'setShowQRInPlayer', show: false });
    expect(container.querySelector('[role=listbox]')).toBeNull();
    expect(getCurrentFocusKey()).toBe(keys.settingsQrToggle);
    expect(qrButton()).not.toBeNull();
    roomUpdate({ showQRInPlayer: false });
    expect(qrButton()).toBeNull();

    await remote(13, keys.settingsLock);
    expect(send).toHaveBeenLastCalledWith({ type: 'lockRoom' });
    roomUpdate({ locked: true });
    expect(container.textContent).toContain('unlockRoom');
    await remote(13, keys.settingsLock);
    expect(send).toHaveBeenLastCalledWith({ type: 'unlockRoom' });

    act(() => vi.advanceTimersByTime(5000));
    expect(settingsOpen()).toBe(true);
    await remote(10009);
    expect(settingsOpen()).toBe(false);
    expect(getCurrentFocusKey()).toBe(keys.ctrlPlayPause);
});

it('opens settings from an idle room without a QR and lets the host close the room', async () => {
    useYouTubeStore.setState((state) => ({
        room: state.room && {
            ...state.room,
            playingNow: null,
            videoQueue: [],
            showQRInPlayer: false,
        },
    }));
    await mount();
    expect(container.querySelector('[data-testid=youtube-player]')).toBeNull();
    expect(container.textContent).toContain('tvRoomCode: 1234');
    expect(getCurrentFocusKey()).toBe(keys.idleQr);

    await remote(13);
    expect(settingsOpen()).toBe(true);
    await remote(13, keys.settingsClose);
    expect(settingsOpen()).toBe(false);
    expect(getCurrentFocusKey()).toBe(keys.idleQr);
    expect(send).not.toHaveBeenCalled();

    await remote(13);
    await remote(13, keys.settingsCloseRoom);
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'closeRoom' });
    expect(settingsOpen()).toBe(false);
});

it('lets a guest inspect participants, select a language, and leave without host controls', async () => {
    useYouTubeStore.setState({ participantId: guest.deviceId });
    await mount();
    await remote(38);
    await remote(13, keys.ctrlSettings);
    expect(settingsOpen()).toBe(true);
    expect(container.textContent).not.toMatch(/lockRoom|closeRoom/);

    await remote(13, keys.settingsParticipants);
    const list = container.querySelector('[role=region][aria-label=participants]');
    expect(list?.textContent).toMatch(/Living room TV.*Guest phone/);
    await remote(38);
    expect(container.querySelector('[role=region][aria-label=participants]')).toBeNull();
    expect(getCurrentFocusKey()).toBe(keys.settingsParticipants);

    await remote(13, keys.settingsLocale);
    expect(getCurrentFocusKey()).toBe(`${keys.settingsLocale}_en`);
    await remote(13, `${keys.settingsLocale}_vi`);
    expect(changeLocale).toHaveBeenCalledExactlyOnceWith('vi');
    await remote(13, keys.settingsLeave);
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'leaveRoom' });
    expect(settingsOpen()).toBe(false);
});

it('drives playback and the queue with the remote, then auto-hides the player controls', async () => {
    await mount();
    const player = connectPlayer();
    expect(player.setVolume).toHaveBeenCalledWith(27);
    expect(player.seekTo).toHaveBeenCalledWith(32, true);
    expect(embed.opts?.playerVars).toMatchObject({ controls: 0, disablekb: 1, autoplay: 0 });
    const controlsHidden = () =>
        container
            .querySelector('[role=toolbar][aria-label=controls]')
            ?.closest('[aria-hidden=true]') != null;
    expect(controlsHidden()).toBe(true);

    await remote(38);
    expect(getCurrentFocusKey()).toBe(keys.ctrlPlayPause);
    await remote(13);
    expect(player.playVideo).toHaveBeenCalled();
    expect(send).toHaveBeenLastCalledWith({ type: 'play' });
    await remote(10252);
    expect(player.pauseVideo).toHaveBeenCalled();
    expect(send).toHaveBeenLastCalledWith({ type: 'pause' });
    await remote(417);
    expect(player.seekTo).toHaveBeenLastCalledWith(42, true);
    expect(send).toHaveBeenLastCalledWith({ type: 'seek', time: 42 });
    await remote(412);
    expect(player.seekTo).toHaveBeenLastCalledWith(32, true);
    expect(send).toHaveBeenLastCalledWith({ type: 'seek', time: 32 });
    await remote(10233);
    expect(send).toHaveBeenLastCalledWith({ type: 'nextVideo' });

    await remote(40);
    expect(getCurrentFocusKey()).toBe(keys.queueItem(current.id));
    await remote(13, keys.queueItem(next.id));
    expect(send).toHaveBeenLastCalledWith({ type: 'playNow', video: next });
    await remote(10009);
    expect(getCurrentFocusKey()).toBe(keys.ctrlPlayPause);
    expect(controlsHidden()).toBe(false);
    act(() => vi.advanceTimersByTime(5000));
    expect(controlsHidden()).toBe(true);
    await remote(38);
    expect(controlsHidden()).toBe(false);
    await remote(10009);
    expect(controlsHidden()).toBe(true);
});

it.each(['back', 'replay', 'play next', 'countdown'])(
    'handles %s from the next-up overlay',
    async (action) => {
        await mount();
        const player = connectPlayer();
        player.updateState(YT.PlayerState.ENDED);
        await settle();
        const overlay = () => container.querySelector('[aria-label=nextUpTitle]');
        expect(overlay()?.querySelector('h2')?.textContent).toBe(next.title);
        expect(container.querySelector('[role=timer]')?.textContent).toBe(
            String(NEXT_VIDEO_COUNTDOWN_SECONDS),
        );
        expect(getCurrentFocusKey()).toBe(keys.nextUpPlayNext);
        expect(qrButton()).toBeNull();
        const playbackMessages = () =>
            send.mock.calls.flat().filter((msg) => msg.type !== 'syncCaptionTracks');

        if (action === 'play next') {
            await remote(13);
            expect(playbackMessages()).toEqual([{ type: 'videoFinished' }]);
            roomUpdate({ playingNow: next, videoQueue: [] });
            expect(overlay()).toBeNull();
            return;
        }
        if (action === 'replay') {
            await remote(13, keys.nextUpReplay);
            expect(player.seekTo).toHaveBeenLastCalledWith(0, true);
            expect(playbackMessages()).toEqual([{ type: 'replay' }]);
        } else if (action === 'back') {
            await remote(10009);
            expect(playbackMessages()).toEqual([]);
        } else {
            act(() => vi.advanceTimersByTime((NEXT_VIDEO_COUNTDOWN_SECONDS - 1) * 1000));
            expect(container.querySelector('[role=timer]')?.textContent).toBe('1');
            expect(playbackMessages()).toEqual([]);
            act(() => vi.advanceTimersByTime(1000));
            expect(playbackMessages()).toEqual([{ type: 'videoFinished' }]);
        }
        expect(overlay()).toBeNull();
        act(() => vi.advanceTimersByTime(NEXT_VIDEO_COUNTDOWN_SECONDS * 1000));
        expect(playbackMessages()).toHaveLength(action === 'back' ? 0 : 1);
    },
);

it('only offers autoplay when the recommendation belongs to the song that ended', async () => {
    await mount();
    const player = connectPlayer();
    roomUpdate({
        videoQueue: [],
        autoPlayNext: true,
        autoPlayCandidate: { video: next, forVideoId: 'old-song' },
    });
    player.updateState(YT.PlayerState.ENDED);
    await settle();
    const overlay = () => container.querySelector('[aria-label=nextUpTitle]');
    expect(overlay()).toBeNull();
    expect(qrButton()).not.toBeNull();

    roomUpdate({ autoPlayCandidate: { video: next, forVideoId: current.id } });
    await settle();
    expect(overlay()?.querySelector('h2')?.textContent).toBe(next.title);
    await remote(13);
    expect(send).toHaveBeenCalledWith({ type: 'videoFinished' });
});

it('does not echo room playback commands but sends an independent player pause', async () => {
    await mount();
    const player = connectPlayer();
    roomUpdate({ isPlaying: true });
    expect(player.playVideo).toHaveBeenCalled();

    player.updateState(YT.PlayerState.PAUSED);
    expect(send).not.toHaveBeenCalledWith({ type: 'pause' });
    player.updateState(YT.PlayerState.PLAYING);
    expect(send).toHaveBeenCalledWith({
        type: 'syncCaptionTracks',
        videoId: current.id,
        tracks: [],
    });
    expect(send).not.toHaveBeenCalledWith({ type: 'play' });

    player.updateState(YT.PlayerState.PAUSED);
    expect(send).toHaveBeenLastCalledWith({ type: 'pause' });
    expect(useYouTubeStore.getState().room?.isPlaying).toBe(false);
});

it('reports one unplayable error per song and loads a replacement in the existing embed', async () => {
    await mount();
    const player = connectPlayer();
    const iframe = player.getIframe();
    expect(iframe).not.toBeNull();
    player.error(101);
    player.error(150);
    expect(send).toHaveBeenCalledExactlyOnceWith({
        type: 'skipUnplayableVideo',
        videoId: current.id,
    });

    roomUpdate({ playingNow: next, videoQueue: [], currentTime: 0, isPlaying: true });
    expect(player.getIframe()).toBe(iframe);
    expect(player.loadVideoById).toHaveBeenCalledWith(next.id);
    player.error(100);
    expect(send.mock.calls).toEqual([
        [{ type: 'skipUnplayableVideo', videoId: current.id }],
        [{ type: 'skipUnplayableVideo', videoId: next.id }],
    ]);
});
