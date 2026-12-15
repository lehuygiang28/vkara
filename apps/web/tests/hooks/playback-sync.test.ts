// @vitest-environment happy-dom
import { normalizePersistedRoom, type PersistedRoom, type RawClientMessage } from '@vkara/room';
import type { YouTubeVideo } from '@vkara/youtube';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { usePlaybackPositionSync } from '@/hooks/use-playback-position-sync';
import { usePlaybackDisplayTime } from '@/hooks/use-playback-display-time';
import { usePlayerAction, type PlayerAction } from '@/hooks/use-player-action';
import { useTikTokPhotoIndexSync } from '@/hooks/use-tiktok-photo-index-sync';
import { cancelPendingQueueAdd } from '@/lib/queue-action-feedback';
import { reconcileTikTokEmbedPause } from '@/lib/tiktok-room-playback';
import {
    handleTikTokPlayerMessage,
    registerTikTokIframe,
    scheduleTikTokEmbedPauseSync,
    resetTikTokPlaybackStateForTests,
} from '@/lib/tiktok-playback-sync';
import {
    markLocalPlaybackCommand,
    markPlaybackCommandSent,
    resetPlaybackSyncForTests,
} from '@/lib/youtube-playback-sync';
import { useActionFeedbackStore } from '@/store/action-feedback-store';
import { useWebSocketStore } from '@/store/websocketStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const send = vi.fn<(message: RawClientMessage) => string>();
const error = vi.fn();
vi.mock('@/providers/websocket-provider', () => ({
    useWebSocket: () => ({ ensureConnectedAndSend: send }),
}));
vi.mock('@/locales/client', () => ({ useI18n: () => String, useScopedI18n: () => String }));
vi.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => error(...args) } }));

const song: YouTubeVideo = {
    id: 'abcdefghijk',
    title: 'First song',
    url: 'https://www.youtube.com/watch?v=abcdefghijk',
    type: 'video',
    duration: 120,
    duration_formatted: '2:00',
    uploadedAt: '',
    views: 0,
    channels: [],
    thumbnails: [],
};
const clip: YouTubeVideo = {
    ...song,
    id: '1234567890123456789',
    source: 'tiktok',
    url: 'https://www.tiktok.com/@artist/video/1234567890123456789',
};
const next = { ...song, id: 'lmnopqrstuv', title: 'A new song '.repeat(6) };

let root: Root;
let actions: PlayerAction;

function setRoom(patch: Partial<PersistedRoom> = {}) {
    const room = normalizePersistedRoom({
        id: '1234',
        playingNow: song,
        currentTime: 12,
        ...patch,
    });
    if (!room) throw new Error('Invalid room fixture');
    act(() => useYouTubeStore.setState({ room }));
    return room;
}

function mountActions() {
    function Harness() {
        actions = usePlayerAction();
        return null;
    }
    act(() => root.render(createElement(Harness)));
}

function mountSync() {
    function Harness() {
        usePlaybackPositionSync();
        return null;
    }
    act(() => root.render(createElement(Harness)));
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.resetAllMocks();
    useWebSocketStore.setState({
        connectionStatus: 'OPEN',
        connectionEpoch: 2,
        roomSessionEpoch: 2,
        sendMessage: send,
    });
    useYouTubeStore.setState({ layoutMode: 'player', layoutModeSource: 'user' });
    root = createRoot(document.createElement('div'));
});

it('shows zero before joining and catches up when hidden playback controls become visible', () => {
    const node = document.createElement('div');
    const displayRoot = createRoot(node);
    function Clock({ hidden }: { hidden?: boolean }) {
        const time = usePlaybackDisplayTime(hidden ? { enabled: false } : undefined);
        return String(time);
    }
    try {
        act(() => displayRoot.render(createElement(Clock)));
        expect(node.textContent).toBe('0');
        setRoom({ playingNow: null, currentTime: 0 });
        expect(node.textContent).toBe('0');
        act(() => displayRoot.render(createElement(Clock, { hidden: true })));
        setRoom({ isPlaying: true, currentTime: 25 });
        act(() => vi.advanceTimersByTime(3_000));
        expect(node.textContent).toBe('25');
        act(() => displayRoot.render(createElement(Clock)));
        expect(node.textContent).toBe('28');
        act(() => vi.advanceTimersByTime(1_000));
        expect(node.textContent).toBe('29');
        setRoom({ isPlaying: false, currentTime: 30 });
        act(() => vi.advanceTimersByTime(3_000));
        expect(node.textContent).toBe('30');
    } finally {
        act(() => displayRoot.unmount());
    }
});

afterEach(() => {
    act(() => root.unmount());
    cancelPendingQueueAdd({ dismissVisible: true });
    useActionFeedbackStore.setState(useActionFeedbackStore.getInitialState());
    useWebSocketStore.setState(useWebSocketStore.getInitialState());
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    resetPlaybackSyncForTests();
    resetTikTokPlaybackStateForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it('waits for the current socket epoch, then reports a periodic anchor and a forced pause anchor', () => {
    setRoom({ isPlaying: true });
    useWebSocketStore.setState({ roomSessionEpoch: 1 });
    mountSync();
    act(() => vi.advanceTimersByTime(15_000));
    expect(send).not.toHaveBeenCalled();

    act(() => useWebSocketStore.setState({ roomSessionEpoch: 2 }));
    expect(send.mock.calls.flat()).toEqual([
        { type: 'syncPlaybackPosition', time: 12, videoId: song.id, force: false, observation: { playbackEpoch: 0, revision: 0 } },
    ]);

    act(() => useYouTubeStore.setState({ layoutMode: 'both' }));
    expect(send).toHaveBeenCalledOnce();
    setRoom({ isPlaying: true, currentTime: 26 });
    act(() => vi.advanceTimersByTime(15_000));
    setRoom({ isPlaying: false, currentTime: 27 });
    act(() => vi.advanceTimersByTime(30_000));
    expect(send.mock.calls.flat().slice(1)).toEqual([
        { type: 'syncPlaybackPosition', time: 26, videoId: song.id, force: false, observation: { playbackEpoch: 0, revision: 0 } },
        { type: 'syncPlaybackPosition', time: 27, videoId: song.id, force: true, observation: { playbackEpoch: 0, revision: 0 } },
    ]);
});

it('does not report from a remote or an empty player and lets the URL-selected host take over', () => {
    useYouTubeStore.setState({ layoutMode: 'remote' });
    mountSync();
    setRoom({ isPlaying: true, playingNow: null });
    act(() => useYouTubeStore.setState({ layoutModeSource: 'url' }));
    act(() => vi.advanceTimersByTime(15_000));
    expect(send).not.toHaveBeenCalled();

    setRoom({ isPlaying: true, playingNow: next, currentTime: 1 });
    expect(send.mock.calls.flat()).toEqual([
        { type: 'syncPlaybackPosition', time: 1, videoId: next.id, force: false, observation: { playbackEpoch: 0, revision: 0 } },
    ]);
});

it('ignores a TikTok embed until ready, rejecting backward and unacknowledged seek positions', () => {
    setRoom({ isPlaying: true, playingNow: clip, currentTime: 30 });
    registerTikTokIframe(document.createElement('iframe'));
    mountSync();
    expect(send).not.toHaveBeenCalled();

    handleTikTokPlayerMessage({ type: 'onPlayerReady', 'x-tiktok-player': true });
    const report = (value: number) =>
        act(() => {
            handleTikTokPlayerMessage({
                type: 'onCurrentTime',
                value: { currentTime: value },
                'x-tiktok-player': true,
            });
            vi.advanceTimersByTime(15_000);
        });
    report(8);
    expect(send).not.toHaveBeenCalled();

    useYouTubeStore.getState().setWsId('tv');
    const commandId = markLocalPlaybackCommand('seek', 40, true);
    markPlaybackCommandSent(commandId);
    const receive = useYouTubeStore.getState().handleServerMessage;
    act(() => receive({ type: 'currentTimeChanged', videoId: clip.id, currentTime: 40 }, String));
    report(40);
    expect(send).not.toHaveBeenCalled();
    act(() =>
        receive({ type: 'playbackSeeked', videoId: clip.id, currentTime: 40, sender: 'tv', command: {
            kind: 'seek', commandId, roomId: useYouTubeStore.getState().room!.id, videoId: clip.id,
            playbackEpoch: 0, revision: 1, currentTime: 40,
        } }, String),
    );
    report(41);
    expect(send.mock.calls.flat()).toEqual([
        { type: 'syncPlaybackPosition', time: 56, videoId: clip.id, force: false, observation: { playbackEpoch: 0, revision: 1 } },
    ]);

    registerTikTokIframe(null);
    setRoom({ isPlaying: false, playingNow: clip, currentTime: 56 });
    expect(send).toHaveBeenCalledOnce();
});

it.each(['local', 'remote'])('rejects an old YouTube sample after a backward %s seek, then accepts the settled position', async (source) => {
    const room = setRoom({ currentTime: 50, isPlaying: true });
    let seconds = 50;
    const player = { seekTo: vi.fn(), getCurrentTime: () => seconds };
    useYouTubeStore.getState().setPlayer(player as unknown as YT.Player);
    let commandId = 'other-client';
    if (source === 'local') {
        mountActions();
        await act(() => actions.handleSeekToSeconds(10));
        const sent = send.mock.lastCall?.[0];
        if (sent?.type !== 'seek') throw new Error('Expected a local seek');
        commandId = sent.commandId;
    }
    act(() => useYouTubeStore.getState().handleServerMessage({ type: 'playbackSeeked', videoId: song.id, currentTime: 10, sender: 'tv', command: {
        kind: 'seek', commandId, roomId: room.id, videoId: song.id, playbackEpoch: 0, revision: 1, currentTime: 10,
    } }, String));
    send.mockClear();
    mountSync();
    expect(send).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(15_000));
    expect(send).not.toHaveBeenCalled();
    seconds = 65;
    act(() => vi.advanceTimersByTime(15_000));
    expect(send).not.toHaveBeenCalled();
    seconds = 12;
    act(() => vi.advanceTimersByTime(400));
    act(() => useWebSocketStore.setState({ roomSessionEpoch: 1 }));
    act(() => useWebSocketStore.setState({ roomSessionEpoch: 2 }));
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'syncPlaybackPosition', time: 12, videoId: song.id, force: false, observation: { playbackEpoch: 0, revision: 1 } });
});

it.each(['local', 'remote'])('reconciles a TikTok pause crossing a %s seek without a stale anchor', (source) => {
    const room = setRoom({ playingNow: clip, currentTime: 50, isPlaying: true });
    registerTikTokIframe(document.createElement('iframe'));
    const notify = (type: string, value?: unknown) => handleTikTokPlayerMessage({ type, value, 'x-tiktok-player': true });
    notify('onPlayerReady');
    notify('onStateChange', 1);
    notify('onCurrentTime', { currentTime: 50 });
    notify('onStateChange', 2);
    scheduleTikTokEmbedPauseSync(() => reconcileTikTokEmbedPause({ videoId: clip.id, ensureConnectedAndSend: send }));
    let commandId = 'other-client';
    if (source === 'local') {
        commandId = markLocalPlaybackCommand('seek', 10, false);
        markPlaybackCommandSent(commandId);
        act(() => vi.advanceTimersByTime(80));
        expect(send).not.toHaveBeenCalled();
    }
    act(() => useYouTubeStore.getState().handleServerMessage({ type: 'playbackSeeked', videoId: clip.id, currentTime: 10, sender: 'tv', command: {
        kind: 'seek', commandId, roomId: room.id, videoId: clip.id, playbackEpoch: 0, revision: 1, currentTime: 10,
    } }, String));
    act(() => {
        notify('onCurrentTime', { currentTime: 51 });
        vi.advanceTimersByTime(80);
    });
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'pause', observation: { playbackEpoch: 0, revision: 1 } });
    expect(useYouTubeStore.getState().room).toMatchObject({ currentTime: 10, isPlaying: false });
});

it('creates a host room before importing a playlist', async () => {
    mountActions();
    const playlist = 'https://www.youtube.com/playlist?list=PL_example';
    await act(async () => {
        void actions.handleImportPlaylist(playlist);
    });
    const beforeJoin = send.mock.calls.flat();
    await act(async () => {
        setRoom({ playingNow: null });
    });
    expect(beforeJoin).toEqual([{ type: 'createRoom', isTvClient: true }]);
    expect(send.mock.calls.flat()).toEqual([
        { type: 'createRoom', isTvClient: true },
        { type: 'importPlaylist', playlistUrlOrId: playlist },
    ]);
    expect(useActionFeedbackStore.getState()).toMatchObject({
        visible: true,
        title: 'toast.importPlaylistHandler',
        variant: 'info',
    });
});

it('reports a room creation timeout and does not send the queued action on a late join', async () => {
    mountActions();
    await act(async () => {
        void actions.handleShuffleQueue();
        await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(error).toHaveBeenCalledWith(
        'toast.sessionNotReady',
        expect.objectContaining({
            id: 'session-not-ready',
        }),
    );
    await act(async () => {
        setRoom();
    });
    expect(send.mock.calls.flat()).toEqual([{ type: 'createRoom', isTvClient: true }]);
});

it('applies volume locally even if the open socket never rejoins the room', async () => {
    setRoom();
    useWebSocketStore.setState({ roomSessionEpoch: 1 });
    mountActions();
    await act(async () => {
        void actions.handleSetVideoVolume(150);
        expect(useYouTubeStore.getState().volume).toBe(100);
        await vi.advanceTimersByTimeAsync(8_000);
    });
    expect(send).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
        'toast.sessionNotReady',
        expect.objectContaining({
            id: 'session-not-ready',
        }),
    );
});

it('deduplicates rapid adds and waits for the room to confirm before showing success', async () => {
    const room = setRoom();
    mountActions();
    await act(async () => {
        await actions.handleAddVideoToQueue(next);
        await actions.handleAddVideoToQueue(next);
    });
    expect(send.mock.calls.flat()).toEqual([{ type: 'addVideo', video: next }]);
    expect(useActionFeedbackStore.getState().visible).toBe(false);

    act(() =>
        useYouTubeStore.getState().handleServerMessage(
            {
                type: 'roomUpdate',
                room: { ...room, videoQueue: [next] },
            },
            String,
        ),
    );
    expect(useActionFeedbackStore.getState()).toMatchObject({
        visible: true,
        title: 'toast.addVideoHandler',
        description: `${next.title.slice(0, 51)}\u2026`,
    });

    await act(async () => {
        await actions.handleAddVideos([]);
        await actions.handleAddVideos([song, next]);
    });
    expect(send).toHaveBeenCalledOnce();
    expect(useActionFeedbackStore.getState()).toMatchObject({
        title: 'toast.alreadyInQueue',
        variant: 'warning',
    });
    await act(async () => {
        await actions.handleAddVideos([song, clip]);
    });
    expect(send).toHaveBeenLastCalledWith({ type: 'addVideos', videos: [song, clip] });
});

it('lets the same priority song be requested again after the current song changes', async () => {
    setRoom();
    mountActions();
    await act(async () => {
        await actions.handleAddVideoAndMoveToTop(next);
        await actions.handleAddVideoAndMoveToTop(next);
    });
    expect(send.mock.calls.flat()).toEqual([{ type: 'addVideoAndMoveToTop', video: next }]);

    setRoom({ playingNow: clip });
    await act(async () => {
        await actions.handleAddVideoAndMoveToTop(next);
    });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith({ type: 'addVideoAndMoveToTop', video: next });
});

it('rejects photo navigation without an active item or beyond a known album boundary', async () => {
    setRoom({ playingNow: null });
    mountActions();
    await act(async () => {
        await actions.handleTikTokPhotoNavigate(1);
    });
    const photo = { ...clip, type: 'photo', tiktokImageCount: 2 };
    setRoom({ playingNow: photo });
    await act(async () => {
        await actions.handleTikTokPhotoNavigate(-1);
    });
    setRoom({ playingNow: photo, tiktokPhotoIndex: 1 });
    await act(async () => {
        await actions.handleTikTokPhotoNavigate(1);
    });
    expect(useYouTubeStore.getState().room?.tiktokPhotoIndex).toBe(1);
    expect(send).not.toHaveBeenCalled();

    setRoom({ playingNow: { ...photo, tiktokImageCount: undefined } });
    await act(async () => {
        await actions.handleTikTokPhotoNavigate(1);
    });
    expect(useYouTubeStore.getState().room?.tiktokPhotoIndex).toBe(1);
    expect(send.mock.calls.flat()).toEqual([
        { type: 'tiktokNavigatePhoto', index: 1, videoId: photo.id },
    ]);
});

it('reports observed photo indices only from the current host room session', () => {
    function Probe() {
        useTikTokPhotoIndexSync();
        return null;
    }
    const photo = { ...clip, type: 'photo' } satisfies YouTubeVideo;
    const image = (value: number) =>
        handleTikTokPlayerMessage({ type: 'onImageChange', value, 'x-tiktok-player': true });

    setRoom({ playingNow: photo });
    useYouTubeStore.setState({ layoutModeSource: 'auto' });
    act(() => root.render(createElement(Probe)));
    image(1);
    expect(send).not.toHaveBeenCalled();

    act(() => {
        useWebSocketStore.setState({ roomSessionEpoch: 1 });
        useYouTubeStore.setState({ layoutModeSource: 'url' });
    });
    image(2);
    expect(send).not.toHaveBeenCalled();

    act(() => useWebSocketStore.setState({ roomSessionEpoch: 2 }));
    image(3);
    image(1);
    expect(send.mock.calls.flat()).toEqual([
        { type: 'syncTikTokPhotoIndex', index: 3, maxIndex: 3, videoId: photo.id, observation: { playbackEpoch: 0, revision: 0 } },
        { type: 'syncTikTokPhotoIndex', index: 1, maxIndex: 3, videoId: photo.id, observation: { playbackEpoch: 0, revision: 0 } },
    ]);
    setRoom({ playingNow: clip });
    image(4);
    expect(send).toHaveBeenCalledTimes(2);
});

it('publishes a photo index received during a pending seek without another image event', () => {
    function Probe() {
        useTikTokPhotoIndexSync();
        return null;
    }
    const photo = { ...clip, type: 'photo' } satisfies YouTubeVideo;
    const room = setRoom({ playingNow: photo });
    act(() => root.render(createElement(Probe)));
    const commandId = markLocalPlaybackCommand('seek', 10, true);
    markPlaybackCommandSent(commandId);
    handleTikTokPlayerMessage({ type: 'onImageChange', value: 2, 'x-tiktok-player': true });
    expect(send).not.toHaveBeenCalled();
    act(() => useYouTubeStore.getState().handleServerMessage({ type: 'playbackSeeked', videoId: photo.id, currentTime: 10, sender: 'tv', command: {
        kind: 'seek', commandId, roomId: room.id, videoId: photo.id, playbackEpoch: 0, revision: 1, currentTime: 10,
    } }, String));
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'syncTikTokPhotoIndex', index: 2, maxIndex: 2, videoId: photo.id, observation: { playbackEpoch: 0, revision: 1 } });
});
