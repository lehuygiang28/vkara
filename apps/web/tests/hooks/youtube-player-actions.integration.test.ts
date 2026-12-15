// @vitest-environment happy-dom
import { ErrorCode, normalizePersistedRoom, type PlaybackCommand } from '@vkara/room';
import { parsePlaybackCommandId } from '@vkara/validators/ws/client-message';
import type { YouTubeVideo } from '@vkara/youtube';
import React, { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { PlaybackScrubber } from '@/components/pages/youtube/PlaybackScrubber';
import { usePlayerAction, type PlayerAction } from '@/hooks/use-player-action';
import { handleTikTokPlayerMessage, registerTikTokIframe, resetTikTokPlaybackStateForTests } from '@/lib/tiktok-playback-sync';
import { resetPlaybackSyncForTests } from '@/lib/youtube-playback-sync';
import { useWebSocketStore } from '@/store/websocketStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const send = vi.fn();
const ready = vi.fn<() => Promise<boolean>>();
const toast = vi.fn();
let layout: 'remote' | 'player';
vi.mock('@/providers/websocket-provider', () => ({
    useWebSocket: () => ({ ensureConnectedAndSend: send }),
}));
vi.mock('@/hooks/use-room-session-ready', () => ({ useWaitForRoomSession: () => ready }));
vi.mock('@/hooks/use-viewport-layout', () => ({
    useEffectiveLayoutMode: () => ({ effectiveLayoutMode: layout }),
}));
vi.mock('@/hooks/use-toast', () => ({ toast: (message: unknown) => toast(message) }));
vi.mock('@/locales/client', () => ({ useI18n: () => String, useScopedI18n: () => String }));

const song: YouTubeVideo = {
    id: 'one',
    title: 'One',
    url: 'https://www.youtube.com/watch?v=one',
    type: 'video',
    duration: 60,
    duration_formatted: '1:00',
    uploadedAt: '',
    views: 0,
    channels: [],
    thumbnails: [],
};
const room = {
    ...normalizePersistedRoom({ id: 'tv', lastActivity: 1 })!,
    playingNow: song,
    currentTime: 12,
};
let root: Root;
let container: HTMLDivElement;
let actions: PlayerAction;
function Harness() {
    actions = usePlayerAction();
    return null;
}

function ScrubberHarness() {
    const { handleSeekToSeconds } = usePlayerAction();
    const displayTime = useYouTubeStore((state) => state.room?.currentTime ?? 0);
    return createElement(PlaybackScrubber, {
        displayTime,
        duration: song.duration,
        onSeek: handleSeekToSeconds,
    });
}

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    layout = 'remote';
    ready.mockResolvedValue(true);
    useWebSocketStore.setState({ connectionStatus: 'OPEN' });
    useYouTubeStore.setState({ room });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    act(() => root.render(createElement(Harness)));
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    useWebSocketStore.setState(useWebSocketStore.getInitialState());
    resetPlaybackSyncForTests();
    resetTikTokPlaybackStateForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const gatedCommands = [
    { action: () => actions.handlePlayVideoNow(song), message: { type: 'replay', commandId: expect.any(String), playbackEpoch: 0 } },
    { action: () => actions.handlePlayNextVideo(), message: { type: 'nextVideo' } },
    {
        action: () => actions.handleRemoveVideoFromQueue(song),
        message: { type: 'removeVideoFromQueue', videoId: song.id },
    },
    { action: () => actions.handlePlayerPlay(), message: { type: 'play' } },
    { action: () => actions.handlePlayerPause(), message: { type: 'pause', observation: { playbackEpoch: 0, revision: 0 }, requiresAck: false } },
    { action: () => actions.handleReplayVideo(), message: { type: 'replay', commandId: expect.any(String), playbackEpoch: 0 } },
    { action: () => actions.handleSeekToSeconds(25), message: { type: 'seek', time: 25, commandId: expect.any(String), playbackEpoch: 0 } },
    {
        action: () => actions.handleTikTokPhotoNavigate(1),
        message: { type: 'tiktokNavigatePhoto', index: 1, videoId: 'slides' },
    },
    {
        action: () => actions.handleMoveVideoToTop(song),
        message: { type: 'moveToTop', videoId: song.id },
    },
    { action: () => actions.handleShuffleQueue(), message: { type: 'shuffleQueue' } },
    { action: () => actions.handleClearQueue(), message: { type: 'clearQueue' } },
    { action: () => actions.handleClearHistory(), message: { type: 'clearHistory' } },
    {
        action: () => actions.handleAddVideoAndMoveToTop(song),
        message: { type: 'addVideoAndMoveToTop', video: song },
    },
    {
        action: () => actions.handleAddVideos([song]),
        message: { type: 'addVideos', videos: [song] },
    },
    {
        action: () => actions.handleImportPlaylist('PL123'),
        message: { type: 'importPlaylist', playlistUrlOrId: 'PL123' },
    },
];

it.each(gatedCommands.map((command, index) => ({ ...command, index })))(
    'blocks $message.type ($index) until the room session is ready',
    async ({ action, message }) => {
        if (message.type === 'tiktokNavigatePhoto' || message.type === 'addVideos') {
            act(() => useYouTubeStore.setState({ room: { ...room, playingNow: slides } }));
        }
        ready.mockResolvedValueOnce(false);
        await act(action);
        expect(send).not.toHaveBeenCalled();
        expect(toast).toHaveBeenCalledWith(
            expect.objectContaining({ title: 'toast.sessionNotReady' }),
        );

        await act(action);
        expect(send).toHaveBeenCalledExactlyOnceWith(message);
    },
);

const slides: YouTubeVideo = {
    ...song,
    type: 'photo',
    id: 'slides',
    url: 'https://www.tiktok.com/@artist/photo/1234567890123456789',
};

it('ignores photo navigation outside the deck or without a current track', async () => {
    act(() =>
        useYouTubeStore.setState({ room: { ...room, playingNow: slides, tiktokPhotoMaxIndex: 2 } }),
    );
    await act(() => actions.handleTikTokPhotoNavigate(-1));
    expect(useYouTubeStore.getState().room?.tiktokPhotoIndex).toBe(0);
    act(() =>
        useYouTubeStore.setState({
            room: { ...room, playingNow: slides, tiktokPhotoIndex: 2, tiktokPhotoMaxIndex: 2 },
        }),
    );
    await act(() => actions.handleTikTokPhotoNavigate(1));
    expect(useYouTubeStore.getState().room?.tiktokPhotoIndex).toBe(2);
    act(() => useYouTubeStore.setState({ room: { ...room, playingNow: null } }));
    await act(() => actions.handleTikTokPhotoNavigate(1));
    expect(send).not.toHaveBeenCalled();
});

it('ignores seeks without a song and floors relative seeks for an unknown duration', async () => {
    act(() => useYouTubeStore.setState({ room: { ...room, playingNow: null } }));
    await act(() => actions.handleSeekToSeconds(22));
    await act(() => actions.handleSeekRelative(10));
    expect(send).not.toHaveBeenCalled();
    expect(useYouTubeStore.getState().room?.currentTime).toBe(12);

    act(() =>
        useYouTubeStore.setState({ room: { ...room, playingNow: { ...song, duration: 0 } } }),
    );
    await act(() => actions.handleSeekRelative(70.9));
    expect(useYouTubeStore.getState().room?.currentTime).toBe(82);
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'seek', time: 82, commandId: expect.any(String), playbackEpoch: 0 });
});

it('seeks the room when End moves the playback thumb to the song duration', async () => {
    await act(() => root.render(createElement(ScrubberHarness)));
    const thumb = container.querySelector<HTMLElement>('[role="slider"]');
    if (!thumb) throw new Error('Expected a playback slider thumb');
    expect(thumb.getAttribute('aria-valuenow')).toBe('12');

    thumb.focus();
    await act(() => {
        thumb.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });

    expect(thumb.getAttribute('aria-valuenow')).toBe('60');
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'seek', time: 60, commandId: expect.any(String), playbackEpoch: 0 });
});

it('waits for a newly created player room before sending a queue command', async () => {
    vi.useFakeTimers();
    layout = 'player';
    act(() => useYouTubeStore.setState({ room: null }));
    let pending: void;
    act(() => {
        pending = actions.handlePlayNextVideo();
    });
    const beforeJoin = send.mock.calls.slice();
    act(() => useYouTubeStore.setState({ volume: 42 }));
    const afterUnrelatedUpdate = send.mock.calls.slice();
    await act(async () => {
        useYouTubeStore.setState({ room });
        await pending;
    });
    const create = [{ type: 'createRoom', isTvClient: true }];
    expect(beforeJoin).toEqual([create]);
    expect(afterUnrelatedUpdate).toEqual([create]);
    expect(send.mock.calls).toEqual([create, [{ type: 'nextVideo' }]]);
});

it('does not wait for a later update when room creation supplies a room immediately', async () => {
    layout = 'player';
    act(() => useYouTubeStore.setState({ room: null }));
    send.mockImplementationOnce(() => useYouTubeStore.setState({ room }));
    await act(() => actions.handlePlayNextVideo());
    expect(send.mock.calls).toEqual([
        [{ type: 'createRoom', isTvClient: true }],
        [{ type: 'nextVideo' }],
    ]);
});

it('pauses the active TikTok only after the server broadcasts pause', async () => {
    const iframe = document.createElement('iframe');
    const postMessage = vi.fn();
    Object.defineProperty(iframe, 'contentWindow', { value: { postMessage } });
    registerTikTokIframe(iframe);
    handleTikTokPlayerMessage({ type: 'onPlayerReady', 'x-tiktok-player': true });
    act(() => useYouTubeStore.setState({ room: { ...room, playingNow: slides, isPlaying: true } }));

    await act(() => actions.handlePlayerPause());
    expect(useYouTubeStore.getState().room?.isPlaying).toBe(true);
    expect(postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'pause' }), '*');
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'pause', observation: { playbackEpoch: 0, revision: 0 }, requiresAck: false });

    act(() => useYouTubeStore.getState().handleServerMessage({ type: 'pause' }, String));
    expect(useYouTubeStore.getState().room?.isPlaying).toBe(false);
    expect(postMessage).toHaveBeenCalledWith({ type: 'pause', 'x-tiktok-player': true }, '*');
});

it('keeps the room and player playing when a newer seek makes an explicit pause stale', async () => {
    const player = { getPlayerState: () => 1, pauseVideo: vi.fn(), seekTo: vi.fn() };
    vi.stubGlobal('YT', { PlayerState: { PLAYING: 1, PAUSED: 2 } });
    act(() => useYouTubeStore.setState({ room: { ...room, isPlaying: true, playbackEpoch: 1 } }));
    useYouTubeStore.getState().setPlayer(player as unknown as YT.Player);
    send.mockReturnValueOnce('pause-request');

    await act(() => actions.handlePlayerPause());

    const seek: PlaybackCommand = {
        kind: 'seek', commandId: 'remote:1', roomId: room.id, videoId: song.id,
        playbackEpoch: 1, revision: 1, currentTime: 35,
    };
    const receive = useYouTubeStore.getState().handleServerMessage;
    act(() => {
        receive({ type: 'playbackSeeked', currentTime: 35, videoId: song.id, sender: 'remote', command: seek }, String);
        receive({ type: 'errorWithCode', code: ErrorCode.INVALID_MESSAGE, requestId: 'pause-request', message: 'Playback changed before pause' }, String);
    });

    expect(useYouTubeStore.getState().room).toMatchObject({ isPlaying: true, currentTime: 35, latestPlaybackCommand: seek });
    expect(player.seekTo).toHaveBeenCalledExactlyOnceWith(35, true);
    expect(player.pauseVideo).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledExactlyOnceWith({
        type: 'pause', observation: { playbackEpoch: 1, revision: 0 }, requiresAck: false,
    });
});

it('applies seeks immediately but does not broadcast a superseded seek after reconnect', async () => {
    let reconnect!: (ready: boolean) => void;
    ready.mockReturnValueOnce(
        new Promise((resolve) => {
            reconnect = resolve;
        }),
    );
    const first = actions.handleSeekToSeconds(24.8);
    expect(useYouTubeStore.getState().room?.currentTime).toBe(24);
    expect(send).not.toHaveBeenCalled();

    await actions.handleSeekToSeconds(100);
    expect(useYouTubeStore.getState().room?.currentTime).toBe(60);
    reconnect(true);
    await first;
    expect(send.mock.calls).toEqual([[{ type: 'seek', time: 60, commandId: expect.any(String), playbackEpoch: 0 }]]);
});

it('sends the selected seek target even if a passive anchor arrives while waiting for the room', async () => {
    let reconnect!: (ready: boolean) => void;
    ready.mockReturnValueOnce(
        new Promise((resolve) => {
            reconnect = resolve;
        }),
    );
    const pending = actions.handleSeekToSeconds(25);
    expect(useYouTubeStore.getState().room?.currentTime).toBe(25);

    await act(async () => {
        useYouTubeStore.getState().handleServerMessage(
            { type: 'currentTimeChanged', videoId: song.id, currentTime: 40, observation: { playbackEpoch: 0, revision: 0 } },
            String,
        );
        expect(useYouTubeStore.getState().room?.currentTime).toBe(25);
        reconnect(true);
        await pending;
    });

    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'seek', time: 25, commandId: expect.any(String), playbackEpoch: 0 });
});

it('rewinds immediately offline and sends the replay once after rejoining the same occurrence', async () => {
    let reconnect!: (ready: boolean) => void;
    ready.mockReturnValueOnce(new Promise((resolve) => { reconnect = resolve; }));
    const player = { seekTo: vi.fn(), setVolume: vi.fn(), getPlayerState: () => 1 };
    vi.stubGlobal('YT', { PlayerState: { PLAYING: 1, PAUSED: 2 } });
    useYouTubeStore.getState().setPlayer(player as unknown as YT.Player);
    const pending = actions.handleReplayVideo();
    expect(player.seekTo).toHaveBeenCalledExactlyOnceWith(0, true);
    expect(send).not.toHaveBeenCalled();

    await act(async () => {
        useYouTubeStore.getState().handleServerMessage({ type: 'roomJoined', room: { ...room, isPlaying: true, currentTime: 40 }, yourId: 'rejoined' }, String);
        reconnect(true);
        await pending;
    });
    expect(player.seekTo).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'replay', commandId: expect.any(String), playbackEpoch: 0 });
});

it('restores the paused iframe after same-video Play Now times out without sending the replay', async () => {
    const pausedRoom = { ...room, isPlaying: false, currentTime: 60 };
    vi.stubGlobal('YT', { PlayerState: { PLAYING: 1, PAUSED: 2 } });
    let playerState = 2;
    const player = {
        seekTo: vi.fn(), setVolume: vi.fn(), getPlayerState: () => playerState,
        playVideo: vi.fn(() => { playerState = 1; }),
        pauseVideo: vi.fn(() => { playerState = 2; }),
    };
    useYouTubeStore.setState({ room: pausedRoom, player: player as unknown as YT.Player });
    ready.mockResolvedValueOnce(false);

    await act(() => actions.handlePlayVideoNow(song));
    expect(player.seekTo).toHaveBeenCalledExactlyOnceWith(0, true);
    expect(player.playVideo).toHaveBeenCalledOnce();

    act(() => useYouTubeStore.getState().handleServerMessage({ type: 'roomJoined', room: pausedRoom, yourId: 'rejoined' }, String));
    expect(player.seekTo.mock.calls).toEqual([[0, true], [60, true]]);
    expect(player.pauseVideo).toHaveBeenCalledOnce();
    expect(useYouTubeStore.getState().room).toMatchObject({ isPlaying: false, currentTime: 60 });
    expect(send).not.toHaveBeenCalled();
});

it('keeps command IDs sequenced on resume and gives a fresh participant a new prefix on the same track', async () => {
    const receive = useYouTubeStore.getState().handleServerMessage;
    const join = (yourId: string, yourParticipantId: string) => receive({ type: 'roomJoined', room, yourId, yourParticipantId }, String);
    act(() => join('socket-1', 'seat-1'));
    await act(() => actions.handleSeekToSeconds(15));
    act(() => join('socket-2', 'seat-1'));
    await act(() => actions.handleSeekToSeconds(20));
    act(() => {
        receive({ type: 'leftRoom' }, String);
        join('socket-3', 'seat-2');
    });
    await act(() => actions.handlePlayVideoNow(song));

    const [first, resumed, fresh] = send.mock.calls.map(([request]) => parsePlaybackCommandId(request.commandId));
    expect(first).toMatchObject({ prefix: expect.any(String), sequence: expect.any(Number) });
    expect(resumed).toEqual({ prefix: first?.prefix, sequence: (first?.sequence ?? 0) + 1 });
    expect(fresh?.prefix).not.toBe(first?.prefix);
    expect(fresh).toMatchObject({ prefix: expect.any(String), sequence: 1 });
});

it('does not send an offline replay under a different participant after reconnect', async () => {
    const wait = Promise.withResolvers<boolean>();
    ready.mockReturnValueOnce(wait.promise);
    useYouTubeStore.setState({ participantId: 'old-seat' });
    const pending = actions.handlePlayVideoNow(song);

    await act(async () => {
        useYouTubeStore.getState().handleServerMessage({ type: 'roomJoined', room, yourId: 'replacement', yourParticipantId: 'new-seat' }, String);
        wait.resolve(true);
        await pending;
    });

    expect(useYouTubeStore.getState().room).toMatchObject({ currentTime: 12, isPlaying: false });
    expect(send).not.toHaveBeenCalled();
});

it('keeps an offline replay playing through a paused rejoin and sends it before the latest seek', async () => {
    let reconnect!: (ready: boolean) => void;
    const waiting = new Promise<boolean>((resolve) => { reconnect = resolve; });
    ready.mockReturnValue(waiting);
    vi.stubGlobal('YT', { PlayerState: { PLAYING: 1, PAUSED: 2 } });
    const player = { seekTo: vi.fn(), setVolume: vi.fn(), playVideo: vi.fn(), pauseVideo: vi.fn(), getPlayerState: () => 2 };
    useYouTubeStore.getState().setPlayer(player as unknown as YT.Player);
    const replay = actions.handleReplayVideo();
    const seek = actions.handleSeekToSeconds(25);
    expect(send).not.toHaveBeenCalled();

    await act(async () => {
        useYouTubeStore.getState().handleServerMessage({ type: 'roomJoined', room: { ...room, isPlaying: false }, yourId: 'rejoined' }, String);
        expect(useYouTubeStore.getState().room).toMatchObject({ currentTime: 25, isPlaying: true });
        reconnect(true);
        await Promise.all([replay, seek]);
    });
    expect(player.pauseVideo).not.toHaveBeenCalled();
    expect(player.seekTo.mock.calls).toEqual([[0, true], [25, true]]);
    expect(send.mock.calls.flat()).toEqual([
        { type: 'replay', commandId: expect.any(String), playbackEpoch: 0 },
        { type: 'seek', commandId: expect.any(String), playbackEpoch: 0, time: 25 },
    ]);
});

it.each(['', 'sent-request'])('reconciles an unconfirmed send without resending it (%j)', async (result) => {
    vi.useFakeTimers();
    send.mockReturnValueOnce(result);
    const forceReconnect = vi.fn();
    useWebSocketStore.setState({ forceReconnect });
    await act(() => actions.handleSeekToSeconds(25));
    await act(() => vi.advanceTimersByTime(5000));
    expect(forceReconnect).toHaveBeenCalledOnce();
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'toast.playbackCommandUnconfirmed' }));
    act(() => useYouTubeStore.getState().handleServerMessage({ type: 'roomJoined', room, yourId: 'rejoined' }, String));
    expect(useYouTubeStore.getState().room?.currentTime).toBe(12);
    expect(send).toHaveBeenCalledOnce();
});

it('moves the local player only for the three optimistic seeks, never their delayed echoes', async () => {
    const player = { seekTo: vi.fn() };
    useYouTubeStore.getState().setPlayer(player as unknown as YT.Player);
    for (const seconds of [30, 31, 30]) await act(() => actions.handleSeekToSeconds(seconds));

    expect(send.mock.calls.map(([request]) => request.time)).toEqual([30, 31, 30]);
    expect(new Set(send.mock.calls.map(([request]) => request.commandId)).size).toBe(3);
    for (const [index, [{ time, commandId }]] of send.mock.calls.entries()) {
        useYouTubeStore.getState().handleServerMessage({
            type: 'playbackSeeked', currentTime: time, videoId: song.id, sender: 'tv',
            command: { kind: 'seek', currentTime: time, commandId, videoId: song.id, roomId: room.id, playbackEpoch: 0, revision: index + 1 },
        }, String);
    }
    expect(player.seekTo.mock.calls).toEqual([[30, true], [31, true], [30, true]]);
});

it('keeps the optimistic seek when the earlier replay snapshot and echo arrive', async () => {
    vi.stubGlobal('YT', { PlayerState: { PLAYING: 1, PAUSED: 2 } });
    const player = { seekTo: vi.fn(), playVideo: vi.fn(), getPlayerState: () => 2 };
    useYouTubeStore.getState().setPlayer(player as unknown as YT.Player);
    await act(() => actions.handleReplayVideo());
    await act(() => actions.handleSeekToSeconds(25));
    const [[replayRequest], [seekRequest]] = send.mock.calls;
    expect(replayRequest).toMatchObject({ type: 'replay', playbackEpoch: 0 });
    expect(seekRequest).toMatchObject({ type: 'seek', time: 25, playbackEpoch: 0 });

    const receive = useYouTubeStore.getState().handleServerMessage;
    const replay = { kind: 'replay', commandId: replayRequest.commandId, roomId: room.id, videoId: song.id, playbackEpoch: 0, revision: 1, currentTime: 0 } as const;
    const scene = { ...room, currentTime: 0, isPlaying: true, latestPlaybackCommand: replay };
    receive({ type: 'roomUpdate', room: scene }, String);
    expect(useYouTubeStore.getState().room?.currentTime).toBe(25);
    receive({ type: 'replay', command: replay }, String);
    expect(useYouTubeStore.getState().room?.currentTime).toBe(25);

    const seek = { ...replay, kind: 'seek', commandId: seekRequest.commandId, currentTime: 25, revision: 2 } as const;
    receive({ type: 'playbackSeeked', currentTime: 25, videoId: song.id, sender: 'tv', command: seek }, String);
    receive({ type: 'roomUpdate', room: scene }, String);
    receive({ type: 'currentTimeChanged', videoId: song.id, currentTime: 42, observation: { playbackEpoch: 0, revision: 1 } }, String);
    expect(useYouTubeStore.getState().room).toMatchObject({ currentTime: 25, isPlaying: true, latestPlaybackCommand: seek });
    expect(player.seekTo.mock.calls).toEqual([[0, true], [25, true]]);
    expect(player.playVideo).toHaveBeenCalledTimes(1);
});

it.each([
    { label: 'left the room', replacement: null },
    { label: 'joined a different room', replacement: { ...room, id: 'other' } },
    { label: 'advanced the queue', replacement: { ...room, playingNow: { ...song, id: 'two' } } },
    { label: 'returned to the same song in a new occurrence', replacement: { ...room, playbackEpoch: 1 } },
])('does not send a deferred seek after the user $label', async ({ replacement }) => {
    let reconnect!: (ready: boolean) => void;
    ready.mockReturnValueOnce(
        new Promise((resolve) => {
            reconnect = resolve;
        }),
    );
    const pending = actions.handleSeekToSeconds(25);
    expect(useYouTubeStore.getState().room?.currentTime).toBe(25);

    await act(async () => {
        useYouTubeStore.setState({ room: replacement });
        reconnect(true);
        await pending;
    });

    expect(send).not.toHaveBeenCalled();
    expect(useYouTubeStore.getState().room).toEqual(replacement);
});

it('uses room time for relative seeks before the TikTok embed is ready', async () => {
    act(() => useYouTubeStore.setState({ room: { ...room, playingNow: slides } }));
    await act(() => actions.handleSeekRelative(5));
    expect(useYouTubeStore.getState().room?.currentTime).toBe(17);
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'seek', time: 17, commandId: expect.any(String), playbackEpoch: 0 });
});

it('replays the current selection but sends playNow for a different song', async () => {
    const next = { ...song, id: 'two', title: 'Two' };
    await actions.handlePlayVideoNow(song);
    await actions.handlePlayVideoNow(next);
    expect(send.mock.calls).toEqual([[{ type: 'replay', commandId: expect.any(String), playbackEpoch: 0 }], [{ type: 'playNow', video: next }]]);
});

it('requires a remote user to join before adding a song, then rejects a song already playing', async () => {
    act(() => useYouTubeStore.setState({ room: null }));
    await actions.handleAddVideoToQueue(song);
    expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'join-required', variant: 'error' }),
    );

    act(() => useYouTubeStore.setState({ room }));
    await actions.handleAddVideoToQueue(song);
    expect(toast).toHaveBeenLastCalledWith(
        expect.objectContaining({ title: 'toast.alreadyInQueue', variant: 'warning' }),
    );
    expect(send).not.toHaveBeenCalled();
});
