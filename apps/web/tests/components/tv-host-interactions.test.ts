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
import {
    resetSettingsSectionOpenForTests,
    SETTINGS_SECTION_STORAGE_KEYS,
} from '@/components/settings/settings-section-open';
import type { TikTokTvEmbed } from '@/components/player/tiktok-tv-embed';
import { TV_FOCUS_KEYS as keys } from '@/lib/tv-spatial-nav';
import { resetPlaybackSyncForTests } from '@/lib/youtube-playback-sync';
import { NEXT_VIDEO_COUNTDOWN_SECONDS, useCountdownStore } from '@/store/countdownTimersStore';
import { useWebSocketStore } from '@/store/websocketStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const send = vi.fn<(message: RawClientMessage) => string>();
const pause = { type: 'pause', observation: { playbackEpoch: 0, revision: 0 } };
const explicitPause = { ...pause, requiresAck: false };
const changeLocale = vi.fn();
const socket = { connectionStatus: 'OPEN', ensureConnectedAndSend: send };
let embed: YouTubeProps;
let tiktokEmbed: React.ComponentProps<typeof TikTokTvEmbed>;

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
vi.mock('@/components/player/tiktok-tv-embed', () => ({
    TikTokTvEmbed: (props: React.ComponentProps<typeof TikTokTvEmbed>) => {
        tiktokEmbed = props;
        return h('div', { 'aria-label': `TikTok video ${props.videoId}` });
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
const tikTok = {
    ...current,
    id: '1234567890123456789',
    source: 'tiktok' as const,
    url: 'https://www.tiktok.com/@karaoke/video/1234567890123456789',
};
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
    window.localStorage.removeItem(SETTINGS_SECTION_STORAGE_KEYS.tvMore);
    resetSettingsSectionOpenForTests();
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

function connectPlayer({ state = YT.PlayerState.PAUSED, seconds = 12 } = {}) {
    const iframeApi = {
        getIframe: () => container.querySelector('[data-testid=youtube-player]'),
        getPlayerState: () => state,
        getCurrentTime: () => seconds,
        getDuration: () => 100,
        setVolume: vi.fn(),
        setPlaybackQuality: vi.fn(),
        getOption: vi.fn(() => []),
        setOption: vi.fn(),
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
        readyAgain() {
            act(() => embed.onReady?.({ target, data: undefined }));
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

    expect(container.textContent).not.toContain('languageEnglish');
    await remote(13, keys.settingsMore);
    expect(getCurrentFocusKey()).toBe(keys.settingsMore);
    await remote(13, keys.settingsLocale);
    expect(getCurrentFocusKey()).toBe(`${keys.settingsLocale}_en`);
    await remote(13, `${keys.settingsLocale}_vi`);
    expect(changeLocale).toHaveBeenCalledExactlyOnceWith('vi');
    await remote(13, keys.settingsLeave);
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'leaveRoom' });
    expect(settingsOpen()).toBe(false);
});

it('lets a guest unlock a locked room and dismisses an open QR dropdown on Up', async () => {
    const initialRoom = useYouTubeStore.getState().room;
    if (!initialRoom) throw new Error('Expected a room');
    useYouTubeStore.setState({ participantId: guest.deviceId, room: { ...initialRoom, locked: true } });
    await mount();
    act(() => qrButton()?.click());
    await settle();

    const scroll = container.querySelector<HTMLElement>('.tv-settings-scroll');
    if (!scroll) throw new Error('Expected settings scroll container');
    const scrollTo = vi.spyOn(scroll, 'scrollTo');
    scroll.scrollTop = 40;
    await remote(38, keys.settingsQrToggle);
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
    expect(getCurrentFocusKey()).toBe(keys.settingsQrToggle);

    await remote(13, keys.settingsQrToggle);
    expect(container.querySelector('[role=listbox]')).not.toBeNull();
    await remote(38, keys.settingsQrToggle);
    expect(container.querySelector('[role=listbox]')).toBeNull();
    expect(getCurrentFocusKey()).toBe(keys.settingsQrToggle);
    expect(container.textContent).not.toContain('closeRoom');

    await remote(13, keys.settingsLock);
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'unlockRoom' });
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
    expect(send).toHaveBeenLastCalledWith(explicitPause);
    expect(player.pauseVideo).not.toHaveBeenCalled();
    act(() => useWebSocketStore.setState({ lastMessage: { type: 'pause' } }));
    expect(player.pauseVideo).toHaveBeenCalledOnce();
    await remote(417);
    expect(player.seekTo).toHaveBeenLastCalledWith(42, true);
    expect(send).toHaveBeenLastCalledWith({ type: 'seek', time: 42, commandId: expect.any(String), playbackEpoch: 0 });
    await remote(412);
    expect(player.seekTo).toHaveBeenLastCalledWith(32, true);
    expect(send).toHaveBeenLastCalledWith({ type: 'seek', time: 32, commandId: expect.any(String), playbackEpoch: 0 });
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

it('only moves the mounted TV player for explicit websocket seeks', async () => {
    await mount();
    const player = connectPlayer({ seconds: 32 });
    expect(player.seekTo).not.toHaveBeenCalled();

    act(() =>
        useWebSocketStore.setState({
            lastMessage: { type: 'currentTimeChanged', videoId: current.id, currentTime: 40, observation: { playbackEpoch: 0, revision: 0 } },
        }),
    );
    expect(useYouTubeStore.getState().room?.currentTime).toBe(40);
    expect(player.getCurrentTime()).toBe(32);
    expect(player.seekTo).not.toHaveBeenCalled();

    act(() =>
        useWebSocketStore.setState({
            lastMessage: {
                type: 'playbackSeeked',
                videoId: current.id,
                currentTime: 1,
                sender: 'phone',
                command: { kind: 'seek', commandId: 'phone-seek', roomId: '1234', videoId: current.id, playbackEpoch: 0, revision: 1, currentTime: 1 },
            },
        }),
    );
    expect(useYouTubeStore.getState().room?.currentTime).toBe(1);
    expect(player.seekTo).toHaveBeenCalledExactlyOnceWith(1, true);
});

it('shows a duration fallback for queued videos, but omits duration and views for live streams', async () => {
    const initialRoom = useYouTubeStore.getState().room;
    if (!initialRoom) throw new Error('Expected a room');
    const live = { ...current, id: 'live', title: 'Live karaoke', isLive: true, views: 999 };
    const unknown = { ...next, id: 'unknown', title: 'Unknown length', duration: 0, duration_formatted: '' };
    useYouTubeStore.setState({ room: { ...initialRoom, videoQueue: [
        { ...next, duration: 65, duration_formatted: '', views: 321 }, live, unknown,
    ] } });
    await mount();
    await remote(38);
    await remote(40);

    const cardText = (id: string) => container.querySelector(`[data-tv-queue-item="${id}"]`)?.textContent;
    expect(cardText(next.id)).toContain('1:05');
    expect(cardText(next.id)).toContain('321 views');
    expect(cardText(live.id)).toContain(live.title);
    expect(cardText(live.id)).not.toMatch(/1:40|999 views/);
    expect(cardText(unknown.id)).toContain(unknown.title);
    expect(cardText(unknown.id)).not.toContain('0:00');
    await remote(38, keys.queueItem(next.id));
    expect(getCurrentFocusKey()).toBe(keys.ctrlPlayPause);
    expect(send).not.toHaveBeenCalled();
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
            expect(playbackMessages()).toEqual([{ type: 'replay', commandId: expect.any(String), playbackEpoch: 0 }]);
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

const finishedMessages = () => send.mock.calls.flat().filter((msg) => msg.type === 'videoFinished');

it.each([false, true])('finishes an empty queue once with autoplay set to %s', async (autoPlayNext) => {
    await mount();
    const player = connectPlayer();
    roomUpdate({ videoQueue: [], autoPlayNext });
    player.updateState(YT.PlayerState.ENDED);
    if (autoPlayNext) {
        act(() => vi.advanceTimersByTime(4999));
        expect(finishedMessages()).toEqual([]);
        act(() => vi.advanceTimersByTime(1));
    }
    expect(finishedMessages()).toEqual([{ type: 'videoFinished' }]);

    player.updateState(YT.PlayerState.PLAYING);
    player.updateState(YT.PlayerState.ENDED);
    roomUpdate({ currentTime: 0 });
    act(() => vi.advanceTimersByTime(5000));
    expect(finishedMessages()).toEqual([{ type: 'videoFinished' }]);
});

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

    act(() => vi.advanceTimersByTime(3000));
    roomUpdate({ autoPlayCandidate: { video: next, forVideoId: current.id } });
    await settle();
    expect(overlay()?.querySelector('h2')?.textContent).toBe(next.title);
    act(() => vi.advanceTimersByTime(2000));
    expect(finishedMessages()).toEqual([]);
    await remote(13);
    expect(finishedMessages()).toEqual([{ type: 'videoFinished' }]);
});

it('does not finish a live embed with an empty queue', async () => {
    await mount();
    roomUpdate({ playingNow: { ...tikTok, isLive: true }, videoQueue: [] });
    await settle();
    act(() => tiktokEmbed.onEndedAction?.());
    act(() => vi.advanceTimersByTime(5000));
    expect(finishedMessages()).toEqual([]);
});

it('sends Play Next once even when the room update arrives after the countdown', async () => {
    await mount();
    const player = connectPlayer();
    player.updateState(YT.PlayerState.ENDED);
    await settle();
    await remote(13, keys.nextUpPlayNext);
    expect(send.mock.calls.filter(([msg]) => msg.type === 'videoFinished')).toHaveLength(1);

    act(() => vi.advanceTimersByTime(NEXT_VIDEO_COUNTDOWN_SECONDS * 1000));
    expect(send.mock.calls.filter(([msg]) => msg.type === 'videoFinished')).toHaveLength(1);
});

it('does not echo room playback commands but sends an independent player pause', async () => {
    await mount();
    const player = connectPlayer();
    roomUpdate({ isPlaying: true });
    expect(player.playVideo).toHaveBeenCalled();

    player.updateState(YT.PlayerState.PAUSED);
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'pause' }));
    player.updateState(YT.PlayerState.PLAYING);
    expect(send).toHaveBeenCalledWith({
        type: 'syncCaptionTracks',
        videoId: current.id,
        tracks: [],
    });
    expect(send).not.toHaveBeenCalledWith({ type: 'play' });

    player.updateState(YT.PlayerState.PAUSED);
    expect(send).toHaveBeenLastCalledWith(pause);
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

it('keeps the YouTube player across a TikTok song and routes TikTok playback and errors', async () => {
    await mount();
    const player = connectPlayer({ state: YT.PlayerState.PLAYING });
    roomUpdate({ isPlaying: true });
    player.pauseVideo.mockClear();
    const youtube = player.getIframe();
    roomUpdate({ playingNow: tikTok, isPlaying: false, currentTime: 24 });
    await settle();
    expect(tiktokEmbed).toMatchObject({ videoId: tikTok.id, autoplay: false, startSeconds: 24 });
    expect(player.getIframe()).toBe(youtube);
    expect(youtube?.closest('[aria-hidden]')?.getAttribute('aria-hidden')).toBe('true');
    expect(player.pauseVideo).toHaveBeenCalledOnce();

    send.mockClear();
    act(() => tiktokEmbed.onPlayingChangeAction?.({ playing: true }));
    act(() => tiktokEmbed.onPlayingChangeAction?.({ playing: true }));
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'play' });
    act(() => tiktokEmbed.onPlayingChangeAction?.({ playing: false }));
    expect(send).toHaveBeenLastCalledWith({ type: 'pause', observation: { playbackEpoch: 0, revision: 0 } });
    act(() => tiktokEmbed.onPlayerErrorAction?.());
    act(() => tiktokEmbed.onPlayerErrorAction?.());
    expect(send.mock.calls.filter(([msg]) => msg.type === 'skipUnplayableVideo')).toEqual([
        [{ type: 'skipUnplayableVideo', videoId: tikTok.id }],
    ]);
    act(() => tiktokEmbed.onEndedAction?.());
    await settle();
    expect(container.querySelector('[aria-label=nextUpTitle] h2')?.textContent).toBe(next.title);

    roomUpdate({ playingNow: next, videoQueue: [], currentTime: 0 });
    expect(player.getIframe()).toBe(youtube);
    expect(youtube?.closest('[aria-hidden]')?.getAttribute('aria-hidden')).toBe('false');
    expect(player.cueVideoById).toHaveBeenCalledWith(next.id);
    expect(container.querySelector(`[aria-label="TikTok video ${tikTok.id}"]`)).toBeNull();
});

it('starts a TV session with TikTok without mounting a YouTube player', async () => {
    useYouTubeStore.setState({ room: { ...room, playingNow: tikTok, currentTime: 18 } });
    await mount();
    expect(tiktokEmbed).toMatchObject({ videoId: tikTok.id, startSeconds: 18 });
    expect(container.querySelector('[data-testid=youtube-player]')).toBeNull();
});

it('shows view counts for on-demand songs and live status without progress for streams', async () => {
    await mount();
    await remote(38);
    roomUpdate({ playingNow: { ...current, views: 1200 } });
    expect(container.querySelector('.tv-player-top-bar')?.textContent).toContain('views');
    expect(container.querySelector('[aria-label="Playback progress"]')?.textContent).toContain(
        '1:40',
    );

    const player = connectPlayer({ seconds: 32 });
    expect(player.seekTo).not.toHaveBeenCalled();
    // @ts-expect-error YouTube reports 153 for missing client identification; its types omit it.
    player.error(153);
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'skipUnplayableVideo' }));
    roomUpdate({ playingNow: { ...current, views: 1200, isLive: true } });
    const topBar = container.querySelector('.tv-player-top-bar');
    expect(topBar?.textContent).toContain('liveNow');
    expect(topBar?.textContent).not.toContain('views');
    expect(container.querySelector('[aria-label="Playback progress"]')).toBeNull();
    player.updateState(YT.PlayerState.ENDED);
    await settle();
    expect(container.querySelector('[aria-label=nextUpTitle]')).toBeNull();
});

it('reports independent buffering, play and end changes when no room seek is pending', async () => {
    await mount();
    const player = connectPlayer({ seconds: 32 });
    send.mockClear();
    player.updateState(YT.PlayerState.PLAYING);
    expect(send).toHaveBeenCalledWith({ type: 'play' });
    player.updateState(YT.PlayerState.PAUSED);
    expect(send).toHaveBeenLastCalledWith(pause);
    player.updateState(YT.PlayerState.BUFFERING);
    expect(send).toHaveBeenLastCalledWith({ type: 'play' });
    player.updateState(YT.PlayerState.ENDED);
    expect(send).toHaveBeenLastCalledWith(pause);
    player.updateState(YT.PlayerState.PLAYING);
    expect(send.mock.calls.filter(([msg]) => msg.type === 'play')).toHaveLength(2);
    expect(useCountdownStore.getState().shouldShowTimer).toBe(false);
});

it('reapplies caption preferences after readiness and ignores late iframe events after leaving', async () => {
    await mount();
    const player = connectPlayer();
    player.readyAgain();
    roomUpdate({ captionsEnabled: true, captionsLanguage: 'en', captionTracks: [] });
    expect(player.setOption).toHaveBeenLastCalledWith('captions', 'track', { languageCode: 'en' });
    send.mockClear();
    act(() => useYouTubeStore.setState({ room: null, volume: 41 }));
    expect(container.querySelector('[data-testid=youtube-player]')).toBeNull();
    player.readyAgain();
    expect(player.setVolume).toHaveBeenLastCalledWith(41);
    expect(player.setOption).toHaveBeenLastCalledWith('captions', 'track', {});
    player.updateState(YT.PlayerState.CUED);
    player.updateState(YT.PlayerState.ENDED);
    player.error(100);
    expect(send).not.toHaveBeenCalled();
    expect(useCountdownStore.getState().shouldShowTimer).toBe(false);
});

it('honors distinct media keys while settings are open and exits only at the root', async () => {
    await mount();
    const player = connectPlayer();
    const exit = vi.fn();
    vi.stubGlobal('tizen', { application: { getCurrentApplication: () => ({ exit }) } });
    act(() => qrButton()?.click());
    await settle();
    await remote(415);
    expect(player.playVideo).toHaveBeenCalled();
    expect(send).toHaveBeenLastCalledWith({ type: 'play' });
    await remote(19);
    expect(send).toHaveBeenLastCalledWith(explicitPause);
    act(() => useWebSocketStore.setState({ lastMessage: { type: 'pause' } }));
    await remote(10252);
    expect(send).toHaveBeenLastCalledWith({ type: 'play' });
    await remote(413);
    expect(send).toHaveBeenLastCalledWith(explicitPause);
    await remote(10232);
    expect(send).toHaveBeenLastCalledWith({ type: 'replay', commandId: expect.any(String), playbackEpoch: 0 });
    expect(settingsOpen()).toBe(true);

    await remote(10009);
    expect(settingsOpen()).toBe(false);
    await remote(10009);
    expect(exit).not.toHaveBeenCalled();
    await remote(10009);
    expect(exit).toHaveBeenCalledOnce();
    await remote(10182);
    expect(exit).toHaveBeenCalledTimes(2);
});

it('re-seeds the idle QR on navigation but ignores media keys without a song', async () => {
    useYouTubeStore.setState({ room: { ...room, playingNow: null } });
    await mount();
    await remote(415);
    expect(send).not.toHaveBeenCalled();
    await remote(38, keys.appRoot);
    expect(getCurrentFocusKey()).toBe(keys.idleQr);
});

it('restores room settings scrolling and recognizes a host listed in participants', async () => {
    useYouTubeStore.setState({
        room: { ...room, playingNow: current, participants: { tv: host } },
    });
    await mount();
    act(() => qrButton()?.click());
    await settle();
    const scroll = container.querySelector<HTMLElement>('.tv-settings-scroll');
    if (!scroll) throw new Error('Missing settings scroll area');
    const scrollTo = vi.spyOn(scroll, 'scrollTo');
    scroll.scrollTop = 50;
    await remote(38);
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
    expect(getCurrentFocusKey()).toBe(keys.settingsQrToggle);
    await remote(13, keys.settingsLock);
    expect(send).toHaveBeenLastCalledWith({ type: 'lockRoom' });

    await remote(13, keys.settingsQrToggle);
    await remote(38, `${keys.settingsQrToggle}_hide`);
    expect(container.querySelector('[role=listbox]')).not.toBeNull();
    await remote(38, keys.settingsQrToggle);
    expect(container.querySelector('[role=listbox]')).toBeNull();

    act(() => useYouTubeStore.setState({ room: null }));
    expect(settingsOpen()).toBe(false);
});

it('updates TV chrome and applies the room seek when a delayed YouTube iframe becomes ready', async () => {
    await mount();
    const youtube = container.querySelector('[data-testid=youtube-player]');
    expect(youtube).not.toBeNull();
    roomUpdate({ playingNow: next, isPlaying: true, currentTime: 45 });
    expect(container.querySelector('[data-testid=youtube-player]')).toBe(youtube);
    await remote(38);
    expect(container.querySelector('.tv-player-top-bar h1')?.textContent).toBe(next.title);
    const player = connectPlayer();
    expect(player.loadVideoById).toHaveBeenCalledWith(next.id);
    expect(player.seekTo).toHaveBeenCalledWith(45, true);
    expect(player.playVideo).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
});

it('ignores state and error callbacks from the hidden YouTube iframe during a TikTok song', async () => {
    await mount();
    const player = connectPlayer({ seconds: 32 });
    roomUpdate({ playingNow: tikTok, isPlaying: false });
    await settle();
    send.mockClear();

    player.readyAgain();
    player.updateState(YT.PlayerState.PLAYING);
    player.updateState(YT.PlayerState.ENDED);
    player.error(100);

    expect(send).not.toHaveBeenCalled();
    expect(player.setVolume).toHaveBeenCalledOnce();
    expect(useYouTubeStore.getState().room?.isPlaying).toBe(false);
    expect(container.querySelector('[aria-label=nextUpTitle]')).toBeNull();
});

it('focuses Create in the dedicated lobby after leaving a room with settings open', async () => {
    await mount();
    act(() => qrButton()?.click());
    await settle();
    expect(settingsOpen()).toBe(true);

    act(() => useYouTubeStore.setState({ room: null, tvSuppressAutoCreate: true }));
    await settle();
    expect(settingsOpen()).toBe(false);
    expect(getCurrentFocusKey()).toBe(keys.lobbyCreate);
    await remote(13);
    expect(send).toHaveBeenCalledExactlyOnceWith({
        type: 'createRoom',
        isTvClient: true,
        password: undefined,
    });
});

it('returns focus to Participants when moving up from an empty TV roster', async () => {
    await mount();
    act(() => qrButton()?.click());
    await settle();
    roomUpdate({ participants: {} });
    await remote(13, keys.settingsParticipants);
    expect(container.querySelector('[role=region][aria-label=participants]')?.textContent).toContain('participantsEmpty');
    expect(getCurrentFocusKey()).toBe(`${keys.settingsParticipants}_list`);
    await remote(38, keys.settingsParticipants);
    expect(container.querySelector('[role=region][aria-label=participants]')).toBeNull();
    expect(getCurrentFocusKey()).toBe(keys.settingsParticipants);
    expect(send).not.toHaveBeenCalled();
});

function moreSettingsHeader() {
    return container.querySelector('[data-tv-settings-section] [data-focused]');
}

function moreSettingsExpanded() {
    return moreSettingsHeader()?.getAttribute('aria-expanded');
}

it('opens and closes More settings with the remote, keeps focus on its header, and remembers the state', async () => {
    await mount();
    act(() => qrButton()?.click());
    await settle();
    expect(settingsOpen()).toBe(true);
    expect(getCurrentFocusKey()).toBe(keys.settingsQrToggle);

    // Everyday rows stay visible in their existing order; Language sits in the collapsed group.
    const text = container.textContent ?? '';
    const order = ['roomId', 'showQRInPlayer', 'lockRoom', 'participants', 'moreSettings', 'leaveRoom', 'closeRoom', 'close'];
    const positions = order.map((label) => text.indexOf(label));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(moreSettingsExpanded()).toBe('false');
    expect(text).not.toContain('languageEnglish');
    // aria-expanded sits on the focusable header, not on the label text.
    expect(moreSettingsHeader()?.contains(container.querySelector('[data-tv-settings-section] [aria-expanded]'))).toBe(true);
    expect(container.querySelector('[data-tv-settings-section] p[aria-expanded]')).toBeNull();

    await remote(13, keys.settingsMore);
    expect(moreSettingsExpanded()).toBe('true');
    expect(getCurrentFocusKey()).toBe(keys.settingsMore);
    expect(container.textContent).toContain('languageEnglish');
    expect(window.localStorage.getItem(SETTINGS_SECTION_STORAGE_KEYS.tvMore)).toBe('1');

    await remote(13, keys.settingsLocale);
    expect(getCurrentFocusKey()).toBe(`${keys.settingsLocale}_en`);
    await remote(38, `${keys.settingsLocale}_vi`);
    expect(getCurrentFocusKey()).toBe(keys.settingsLocale);

    await remote(13, keys.settingsMore);
    expect(moreSettingsExpanded()).toBe('false');
    expect(getCurrentFocusKey()).toBe(keys.settingsMore);
    expect(container.textContent).not.toContain('languageEnglish');
    expect(window.localStorage.getItem(SETTINGS_SECTION_STORAGE_KEYS.tvMore)).toBe('0');

    // Back still closes the panel and returns focus to where settings were opened from.
    await remote(13, keys.settingsMore);
    await remote(10009);
    expect(settingsOpen()).toBe(false);
    expect(getCurrentFocusKey()).toBe(keys.ctrlPlayPause);

    resetSettingsSectionOpenForTests();
    await remote(38);
    await remote(13, keys.ctrlSettings);
    expect(settingsOpen()).toBe(true);
    expect(getCurrentFocusKey()).toBe(keys.settingsQrToggle);
    expect(moreSettingsExpanded()).toBe('true');
    expect(container.textContent).toContain('languageEnglish');
});
