// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { normalizePersistedRoom, type RawClientMessage, type Room } from '@vkara/room';
import type { YouTubeVideo } from '@vkara/youtube';
import { PlayerColumn } from '@/components/pages/youtube/PlayerColumn';
import type { PlayerEmbedSurfaceMemo } from '@/components/player/player-embed-surface';
import { resetPlaybackSyncForTests } from '@/lib/youtube-playback-sync';
import { NEXT_VIDEO_COUNTDOWN_SECONDS, useCountdownStore } from '@/store/countdownTimersStore';
import { useWebSocketStore } from '@/store/websocketStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const send = vi.fn<(message: RawClientMessage) => string>();
const open = vi.fn();
const prefetch = vi.fn();
const room = normalizePersistedRoom({ id: '1234' });
if (!room) throw new Error('Missing room fixture');
const first: YouTubeVideo = {
    id: 'first',
    title: 'First song',
    type: 'video',
    url: 'https://www.youtube.com/watch?v=first',
    duration: 60,
    duration_formatted: '1:00',
    uploadedAt: '',
    views: 0,
    channels: [],
    thumbnails: [],
};
const next = { ...first, id: 'second', title: 'Second song' };
const tikTok = { ...first, id: '1234567890123456789', source: 'tiktok' as const };
let width: number;
let embed: React.ComponentProps<typeof PlayerEmbedSurfaceMemo>;

vi.mock('@/providers/websocket-provider', () => ({
    useWebSocket: () => ({ ensureConnectedAndSend: send }),
}));
vi.mock('@/locales/client', () => ({
    useCurrentLocale: () => 'en',
    useScopedI18n: () => (key: string) => key,
    useI18n: () => (key: string) => key,
}));
vi.mock('@/hooks/use-change-locale', () => ({ useChangeLocale: () => () => {} }));
vi.mock('@/hooks/use-publish-auto-play-candidate', () => ({
    usePublishAutoPlayCandidate: () => {},
}));
vi.mock('@/hooks/use-viewport-layout', () => ({ useViewportWidth: () => width }));
vi.mock('react-qrcode-logo', () => ({ QRCode: () => null }));
vi.mock('@/components/player/player-embed-surface', () => ({
    PlayerEmbedSurfaceMemo: (props: typeof embed) => {
        embed = props;
        return null;
    },
}));

let root: Root;
function render(props: Partial<React.ComponentProps<typeof PlayerColumn>> = {}) {
    act(() =>
        root.render(
            h(PlayerColumn, {
                effectiveLayoutMode: 'player',
                isTvViewport: false,
                hasFinePointer: true,
                onOpenSettingsAction: open,
                onSettingsPrefetchAction: prefetch,
                ...props,
            }),
        ),
    );
}

function updateRoom(patch: Partial<Room>) {
    const current = useYouTubeStore.getState().room;
    if (!current) throw new Error('Expected an active room');
    act(() => useYouTubeStore.setState({ room: { ...current, ...patch } }));
}

function connectPlayer() {
    let state = YT.PlayerState.PAUSED;
    const api = {
        getPlayerState: () => state,
        getCurrentTime: () => 0,
        getOption: () => [],
        setOption: vi.fn(),
        setVolume: vi.fn(),
        setPlaybackQuality: vi.fn(),
        seekTo: vi.fn(),
        loadVideoById: vi.fn(),
        cueVideoById: vi.fn(),
        playVideo: vi.fn(() => {
            state = YT.PlayerState.PLAYING;
        }),
        pauseVideo: vi.fn(() => {
            state = YT.PlayerState.PAUSED;
        }),
    };
    const target = api as unknown as YT.Player;
    act(() => embed.onYoutubeReadyAction({ target }));
    return {
        ...api,
        readyAgain() {
            act(() => embed.onYoutubeReadyAction({ target }));
        },
        change(nextState: YT.PlayerState) {
            state = nextState;
            act(() => embed.onYoutubeStateChangeAction({ target }));
        },
    };
}
beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('YT', {
        PlayerState: { PLAYING: 1, PAUSED: 2, ENDED: 0, CUED: 5, BUFFERING: 3 },
    });
    vi.clearAllMocks();
    width = 1920;
    useWebSocketStore.setState({ connectionStatus: 'OPEN', sendMessage: send });
    useYouTubeStore.setState({ room: { ...room, playingNow: first, showQRInPlayer: false } });
    root = createRoot(document.body.appendChild(document.createElement('main')));
    render();
});
afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    useWebSocketStore.setState(useWebSocketStore.getInitialState());
    useCountdownStore.getState().reset();
    resetPlaybackSyncForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it('broadcasts play and pause only when the iframe differs from the room', () => {
    function change(value: number) {
        const target = { getPlayerState: () => value } as YT.Player;
        act(() => embed.onYoutubeStateChangeAction({ target }));
    }
    change(YT.PlayerState.PAUSED);
    change(YT.PlayerState.PLAYING);
    expect(useYouTubeStore.getState().room?.isPlaying).toBe(true);
    change(YT.PlayerState.PLAYING);
    change(YT.PlayerState.PAUSED);
    expect(useYouTubeStore.getState().room?.isPlaying).toBe(false);
    expect(send.mock.calls.flat().filter((msg) => ['play', 'pause'].includes(msg.type))).toEqual([
        { type: 'play' },
        { type: 'pause', observation: { playbackEpoch: 0, revision: 0 } },
    ]);
});

it('ignores unrelated errors and skips each unplayable track only once', () => {
    const error = (data: number) =>
        act(() => embed.onYoutubeErrorAction({ data } as YT.OnErrorEvent));
    error(999);
    expect(send).not.toHaveBeenCalled();
    error(101);
    error(150);
    updateRoom({ playingNow: next });
    error(100);
    expect(send.mock.calls).toEqual([
        [{ type: 'skipUnplayableVideo', videoId: 'first' }],
        [{ type: 'skipUnplayableVideo', videoId: 'second' }],
    ]);
});

it('prefetches settings on focus and opens them only on activation in player mode', () => {
    const button = document.querySelector('button')!;
    act(() => button.focus());
    expect(prefetch).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
    act(() => button.click());
    expect(open).toHaveBeenCalledOnce();
    render({ effectiveLayoutMode: 'both' });
    expect(document.querySelector('button')).toBeNull();
});

it('loads the new song when the iframe is ready after a queue advance, then follows later advances', () => {
    updateRoom({ playingNow: next, currentTime: 24, volume: 41, isPlaying: true });
    expect(embed.embedSeedVideoId).toBe(first.id);
    const player = connectPlayer();
    expect(player.loadVideoById).toHaveBeenCalledExactlyOnceWith(next.id);
    expect(player.seekTo).toHaveBeenCalledWith(24, true);
    expect(player.setVolume).toHaveBeenCalledWith(41);

    updateRoom({
        playingNow: first,
        isPlaying: false,
        captionsEnabled: true,
        captionsLanguage: 'en',
    });
    expect(player.cueVideoById).toHaveBeenCalledExactlyOnceWith(first.id);
    expect(player.pauseVideo).toHaveBeenCalled();
    expect(player.setOption).toHaveBeenLastCalledWith('captions', 'track', { languageCode: 'en' });
});

it('keeps YouTube paused while TikTok plays and deduplicates provider-reported failures', () => {
    const player = connectPlayer();
    player.change(YT.PlayerState.PLAYING);
    updateRoom({ playingNow: tikTok, currentTime: 12 });
    expect(embed).toMatchObject({ currentTime: 12, isTikTokNow: true, youtubeEmbedMounted: true });
    expect(player.pauseVideo).toHaveBeenCalledOnce();
    send.mockClear();
    player.readyAgain();
    expect(player.setVolume).toHaveBeenCalledOnce();
    player.change(YT.PlayerState.ENDED);
    act(() => embed.onSkipUnplayableAction(tikTok.id));
    act(() => embed.onSkipUnplayableAction(tikTok.id));
    expect(send).toHaveBeenCalledExactlyOnceWith({
        type: 'skipUnplayableVideo',
        videoId: tikTok.id,
    });
    expect(useCountdownStore.getState().shouldShowTimer).toBe(false);
});

it('treats buffering as active but never advances a live stream on an iframe end event', () => {
    updateRoom({ playingNow: { ...first, isLive: true }, videoQueue: [next] });
    const player = connectPlayer();
    player.change(YT.PlayerState.BUFFERING);
    expect(send).toHaveBeenLastCalledWith({ type: 'play' });
    player.change(YT.PlayerState.ENDED);
    expect(send).toHaveBeenLastCalledWith({ type: 'pause', observation: { playbackEpoch: 0, revision: 0 } });
    expect(useCountdownStore.getState().shouldShowTimer).toBe(false);
    expect(document.body.textContent).not.toContain(next.title);
});

const finishedMessages = () => send.mock.calls.flat().filter((msg) => msg.type === 'videoFinished');

it.each([false, true])('finishes an empty queue once with autoplay set to %s', (autoPlayNext) => {
    updateRoom({ autoPlayNext });
    const player = connectPlayer();
    player.change(YT.PlayerState.ENDED);
    if (autoPlayNext) {
        act(() => vi.advanceTimersByTime(4999));
        expect(finishedMessages()).toEqual([]);
        act(() => vi.advanceTimersByTime(1));
    }
    expect(finishedMessages()).toEqual([{ type: 'videoFinished' }]);

    player.change(YT.PlayerState.PLAYING);
    player.change(YT.PlayerState.ENDED);
    render({ effectiveLayoutMode: 'both' });
    act(() => vi.advanceTimersByTime(5000));
    expect(finishedMessages()).toEqual([{ type: 'videoFinished' }]);
});

it.each(['candidate', 'queued song'])('leaves a late %s to the next-up countdown', (nextSource) => {
    updateRoom({ autoPlayNext: true });
    connectPlayer().change(YT.PlayerState.ENDED);
    act(() => vi.advanceTimersByTime(3000));
    updateRoom(
        nextSource === 'candidate'
            ? { autoPlayCandidate: { video: next, forVideoId: first.id } }
            : { videoQueue: [next] },
    );
    expect(document.body.textContent).toContain(next.title);
    for (let i = 0; i < NEXT_VIDEO_COUNTDOWN_SECONDS; i++) {
        expect(finishedMessages()).toEqual([]);
        act(() => vi.advanceTimersByTime(1000));
    }
    expect(finishedMessages()).toEqual([{ type: 'videoFinished' }]);
});

it('restarts the grace timer when the same song starts a new playback occurrence', () => {
    updateRoom({ autoPlayNext: true, playbackEpoch: 1 });
    connectPlayer().change(YT.PlayerState.ENDED);
    act(() => vi.advanceTimersByTime(3000));
    updateRoom({ playbackEpoch: 2 });
    // The old occurrence's timer was cancelled: its 5s deadline passes without a send.
    act(() => vi.advanceTimersByTime(3000));
    expect(finishedMessages()).toEqual([]);
    act(() => vi.advanceTimersByTime(2000));
    expect(finishedMessages()).toEqual([{ type: 'videoFinished' }]);

    updateRoom({ playingNow: null });
    act(() => vi.advanceTimersByTime(10_000));
    expect(finishedMessages()).toEqual([{ type: 'videoFinished' }]);
});

it('cancels the grace timer when playback resumes', () => {
    updateRoom({ autoPlayNext: true });
    const player = connectPlayer();
    player.change(YT.PlayerState.ENDED);
    act(() => vi.advanceTimersByTime(3000));
    player.change(YT.PlayerState.PLAYING);
    act(() => vi.advanceTimersByTime(5000));
    expect(finishedMessages()).toEqual([]);
});

it('does not finish a live embed with an empty queue', () => {
    updateRoom({ playingNow: { ...tikTok, isLive: true } });
    act(() => embed.onEndedAction());
    act(() => vi.advanceTimersByTime(5000));
    expect(finishedMessages()).toEqual([]);
});

it('does not advance a replacement song when the previous next-up countdown is superseded', () => {
    updateRoom({ videoQueue: [next] });
    const player = connectPlayer();
    player.change(YT.PlayerState.ENDED);
    expect(document.body.textContent).toContain(next.title);
    updateRoom({ playingNow: next, videoQueue: [first] });
    act(() => vi.advanceTimersByTime(NEXT_VIDEO_COUNTDOWN_SECONDS * 1000));
    expect(send).not.toHaveBeenCalledWith({ type: 'videoFinished' });

    act(() => embed.onEndedAction());
    for (let i = 0; i < NEXT_VIDEO_COUNTDOWN_SECONDS; i++) {
        act(() => vi.advanceTimersByTime(1000));
    }
    expect(send.mock.calls.filter(([message]) => message.type === 'videoFinished')).toHaveLength(1);
});

it('shows the mode recovery control on touch and keeps a separate switch for a wide idle TV', () => {
    render({ hasFinePointer: false });
    expect(document.body.textContent).toContain('tvIdleModeHint');
    expect(document.querySelector('[aria-label=settings]')).toBeNull();

    updateRoom({ playingNow: null });
    render({ isTvViewport: true, hasFinePointer: false });
    expect(document.body.textContent).toContain('tvEmptyTitle');
    expect(document.body.textContent).toContain('tvIdleModeHint');

    render({ isTvViewport: true });
    expect(document.body.textContent).not.toContain('tvIdleModeHint');
    expect(document.querySelector('[aria-label=settings]')).toBeNull();
    render({ isTvViewport: true, effectiveLayoutMode: 'both' });
    expect(document.body.textContent).toContain('tvEmptyTitleBoth');
});

it('stops polling caption tracks when the player layout is closed', () => {
    connectPlayer();
    act(() => root.render(null));
    act(() => vi.advanceTimersByTime(3000));
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'syncCaptionTracks' }));
});

it('remains in the TV lobby after leaving instead of offering the stale room QR', () => {
    act(() => useYouTubeStore.getState().enterTvLobby());
    render({ isTvViewport: true, hasFinePointer: false });
    expect(document.body.textContent).not.toContain('1234');
    expect(document.body.textContent).toContain('tvIdleModeHint');
    expect(document.body.textContent).toContain('createButton');
});

it('ignores playback state and end callbacks after leaving the room', () => {
    updateRoom({ videoQueue: [next] });
    const player = connectPlayer();
    const obsolete = embed;
    act(() => useYouTubeStore.getState().enterTvLobby());
    player.change(YT.PlayerState.PLAYING);
    player.change(YT.PlayerState.ENDED);
    act(() => obsolete.onEndedAction());
    expect(useCountdownStore.getState().shouldShowTimer).toBe(false);
    expect(send).not.toHaveBeenCalled();
});
