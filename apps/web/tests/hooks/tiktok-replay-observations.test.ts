// @vitest-environment happy-dom
import { type PlaybackCommand } from '@vkara/room';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useTikTokPhotoIndexSync } from '@/hooks/use-tiktok-photo-index-sync';
import {
    handleTikTokPlayerMessage, registerTikTokIframe, resetTikTokPhotoAfterReplay, resetTikTokPlaybackStateForTests,
} from '@/lib/tiktok-playback-sync';
import { reconcileTikTokEmbedPause } from '@/lib/tiktok-room-playback';
import { markLocalPlaybackCommand, markPlaybackCommandSent, resetPlaybackSyncForTests } from '@/lib/youtube-playback-sync';
import { useWebSocketStore } from '@/store/websocketStore';
import { useYouTubeStore } from '@/store/youtubeStore';
import { createTestPersistedRoom } from '../../../../packages/room/tests/fixtures/room';

const send = vi.hoisted(() => vi.fn(() => 'sent'));
vi.mock('@/lib/ensure-ws-send', () => ({ ensureConnectedAndSend: send }));

const clip = {
    id: '1234567890123456789', title: 'TikTok', type: 'video' as const, source: 'tiktok' as const,
    url: 'https://www.tiktok.com/@artist/video/1234567890123456789', duration: 120, duration_formatted: '2:00',
    uploadedAt: '', views: 0, channels: [], thumbnails: [],
};
const photo = { ...clip, type: 'photo' as const, url: clip.url.replace('/video/', '/photo/') };
const postMessage = vi.fn();
let root: Root;

function message(type: string, value?: unknown) {
    handleTikTokPlayerMessage({ type, value, 'x-tiktok-player': true });
}

function start(playingNow: typeof clip | typeof photo = clip) {
    const room = createTestPersistedRoom({ playingNow, isPlaying: true, playbackEpoch: 0 });
    useYouTubeStore.setState({ room });
    const iframe = document.createElement('iframe');
    Object.defineProperty(iframe, 'contentWindow', { value: { postMessage } });
    registerTikTokIframe(iframe);
    message('onPlayerReady');
    return room;
}

function replay(commandId: string, room: ReturnType<typeof start>): PlaybackCommand {
    return { kind: 'replay', commandId, roomId: room.id, videoId: clip.id, playbackEpoch: 0, revision: 1, currentTime: 0 };
}

function echo(command: PlaybackCommand) {
    act(() => useYouTubeStore.getState().handleServerMessage({ type: 'replay', command }, String));
}

function mountPhotoObserver() {
    function Observer() {
        useTikTokPhotoIndexSync();
        return null;
    }
    act(() => root.render(createElement(Observer)));
}

function pause() {
    message('onStateChange', 2);
    return reconcileTikTokEmbedPause({ videoId: clip.id, ensureConnectedAndSend: send });
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    send.mockClear();
    postMessage.mockClear();
    root = createRoot(document.createElement('div'));
    useYouTubeStore.setState({ room: null, playbackCommandSeen: null, layoutMode: 'player', layoutModeSource: 'user' });
    useWebSocketStore.setState({ connectionStatus: 'OPEN', connectionEpoch: 2, roomSessionEpoch: 2 });
});

afterEach(() => {
    act(() => root.unmount());
    useYouTubeStore.setState({ room: null });
    resetTikTokPlaybackStateForTests();
    resetPlaybackSyncForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it('preserves a real pause after slow seek recovery without playing the paused iframe on rejoin', () => {
    const room = start();
    const commandId = markLocalPlaybackCommand('seek', 10, true);
    markPlaybackCommandSent(commandId);
    pause();
    vi.advanceTimersByTime(30_000);
    useYouTubeStore.getState().handleServerMessage({
        type: 'roomJoined', room: { ...room, latestPlaybackCommand: { ...replay(commandId, room), kind: 'seek', currentTime: 10 } },
        yourId: 'tv',
    }, String);

    expect(postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'play' }), '*');
    expect(send).toHaveBeenCalledWith({ type: 'pause', observation: { playbackEpoch: 0, revision: 1 } });
    expect(useYouTubeStore.getState().room?.isPlaying).toBe(false);
});

it('publishes a pause observed after local replay once its echo arrives', () => {
    const room = start();
    const commandId = markLocalPlaybackCommand('replay', 0, true);
    markPlaybackCommandSent(commandId);
    pause();
    echo(replay(commandId, room));
    expect(send).toHaveBeenCalledWith({ type: 'pause', observation: { playbackEpoch: 0, revision: 1 } });
});

it.each(['resumed', 'replaced player', 'new occurrence', 'remote replay'])('invalidates a waiting pause after %s', (change) => {
    const room = start();
    const commandId = markLocalPlaybackCommand('replay', 0, true);
    markPlaybackCommandSent(commandId);
    pause();
    if (change === 'resumed') message('onStateChange', 1);
    if (change === 'replaced player') {
        registerTikTokIframe(document.createElement('iframe'));
        message('onStateChange', 2);
    }
    if (change === 'new occurrence') {
        useYouTubeStore.setState({ room: { ...room, playbackEpoch: 1 } });
        useYouTubeStore.setState({ room });
    }
    echo(replay(change === 'remote replay' ? 'remote-replay' : commandId, room));
    expect(send).not.toHaveBeenCalled();
    if (change === 'remote replay') {
        expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'play' }), '*');
    }
});

it('publishes the slide observed after local replay once its echo arrives', () => {
    const room = start(photo);
    mountPhotoObserver();
    message('onImageChange', 3);
    send.mockClear();
    const commandId = markLocalPlaybackCommand('replay', 0, true);
    markPlaybackCommandSent(commandId);
    resetTikTokPhotoAfterReplay();
    message('onImageChange', 0);
    message('onImageChange', 1);
    expect(send).not.toHaveBeenCalled();
    echo(replay(commandId, room));
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'syncTikTokPhotoIndex', videoId: photo.id, index: 1, maxIndex: 3,
        observation: { playbackEpoch: 0, revision: 1 } });
});

it('rejects old slides between the replay snapshot, echo and iframe reset confirmation', () => {
    const room = start(photo);
    message('onImageChange', 3);
    mountPhotoObserver();
    const command = replay('remote-replay', room);
    act(() => useYouTubeStore.getState().handleServerMessage({ type: 'roomUpdate', room: { ...room, latestPlaybackCommand: command } }, String));
    message('onImageChange', 3);
    echo(command);
    expect(postMessage).toHaveBeenCalledWith({ type: 'navigateTo', value: 0, 'x-tiktok-player': true }, '*');
    message('onImageChange', 3);
    expect(send).not.toHaveBeenCalled();
    message('onImageChange', 0);
    message('onImageChange', 1);
    expect(send.mock.calls).toEqual([0, 1].map((index) => [{ type: 'syncTikTokPhotoIndex', videoId: photo.id, index, maxIndex: 3,
        observation: { playbackEpoch: 0, revision: 1 } }]));
});
