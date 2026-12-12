// @vitest-environment happy-dom
import { normalizePersistedRoom } from '@vkara/room';
import type { YouTubeVideo } from '@vkara/youtube';
import React, { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { PlaybackScrubber } from '@/components/pages/youtube/PlaybackScrubber';
import { usePlayerAction, type PlayerAction } from '@/hooks/use-player-action';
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
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const gatedCommands = [
    { action: () => actions.handlePlayVideoNow(song), message: { type: 'replay' } },
    { action: () => actions.handlePlayNextVideo(), message: { type: 'nextVideo' } },
    {
        action: () => actions.handleRemoveVideoFromQueue(song),
        message: { type: 'removeVideoFromQueue', videoId: song.id },
    },
    { action: () => actions.handlePlayerPlay(), message: { type: 'play' } },
    { action: () => actions.handlePlayerPause(), message: { type: 'pause' } },
    { action: () => actions.handleReplayVideo(), message: { type: 'replay' } },
    { action: () => actions.handleSeekToSeconds(25), message: { type: 'seek', time: 25 } },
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
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'seek', time: 82 });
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
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'seek', time: 60 });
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

it('pauses the active TikTok through the room and updates local playback state', async () => {
    act(() => useYouTubeStore.setState({ room: { ...room, playingNow: slides, isPlaying: true } }));
    await act(() => actions.handlePlayerPause());
    expect(useYouTubeStore.getState().room?.isPlaying).toBe(false);
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'pause' });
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
    expect(send.mock.calls).toEqual([[{ type: 'seek', time: 60 }]]);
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
            { type: 'currentTimeChanged', videoId: song.id, currentTime: 40 },
            String,
        );
        expect(useYouTubeStore.getState().room?.currentTime).toBe(40);
        reconnect(true);
        await pending;
    });

    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'seek', time: 25 });
});

it.each([
    { label: 'left the room', replacement: null },
    { label: 'joined a different room', replacement: { ...room, id: 'other' } },
    { label: 'advanced the queue', replacement: { ...room, playingNow: { ...song, id: 'two' } } },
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
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'seek', time: 17 });
});

it('replays the current selection but sends playNow for a different song', async () => {
    const next = { ...song, id: 'two', title: 'Two' };
    await actions.handlePlayVideoNow(song);
    await actions.handlePlayVideoNow(next);
    expect(send.mock.calls).toEqual([[{ type: 'replay' }], [{ type: 'playNow', video: next }]]);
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
