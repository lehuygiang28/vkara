// @vitest-environment happy-dom
import { normalizePersistedRoom } from '@vkara/room';
import type { YouTubeVideo } from '@vkara/youtube';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { usePlayerAction, type PlayerAction } from '@/hooks/use-player-action';
import { resetPlaybackSyncForTests } from '@/lib/youtube-playback-sync';
import { useYouTubeStore } from '@/store/youtubeStore';

const send = vi.fn();
const ready = vi.fn<() => Promise<boolean>>();
const toast = vi.fn();
vi.mock('@/providers/websocket-provider', () => ({ useWebSocket: () => ({ ensureConnectedAndSend: send }) }));
vi.mock('@/hooks/use-room-session-ready', () => ({ useWaitForRoomSession: () => ready }));
vi.mock('@/hooks/use-viewport-layout', () => ({ useEffectiveLayoutMode: () => ({ effectiveLayoutMode: 'remote' }) }));
vi.mock('@/hooks/use-toast', () => ({ toast: (message: unknown) => toast(message) }));
vi.mock('@/locales/client', () => ({ useI18n: () => String, useScopedI18n: () => String }));

const song: YouTubeVideo = {
    id: 'one', title: 'One', url: 'https://www.youtube.com/watch?v=one', type: 'video',
    duration: 60, duration_formatted: '1:00', uploadedAt: '', views: 0, channels: [], thumbnails: [],
};
const room = { ...normalizePersistedRoom({ id: 'tv', lastActivity: 1 })!, playingNow: song, currentTime: 12 };
let root: Root;
let actions: PlayerAction;
function Harness() {
    actions = usePlayerAction();
    return null;
}

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    ready.mockResolvedValue(true);
    useYouTubeStore.setState({ room });
    root = createRoot(document.createElement('div'));
    act(() => root.render(createElement(Harness)));
});
afterEach(() => {
    act(() => root.unmount());
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    resetPlaybackSyncForTests();
    vi.unstubAllGlobals();
});

it('applies seeks immediately but does not broadcast a superseded seek after reconnect', async () => {
    let reconnect!: (ready: boolean) => void;
    ready.mockReturnValueOnce(new Promise(resolve => { reconnect = resolve; }));
    const first = actions.handleSeekToSeconds(24.8);
    expect(useYouTubeStore.getState().room?.currentTime).toBe(24);
    expect(send).not.toHaveBeenCalled();

    await actions.handleSeekToSeconds(100);
    expect(useYouTubeStore.getState().room?.currentTime).toBe(60);
    reconnect(true);
    await first;
    expect(send.mock.calls).toEqual([[{ type: 'seek', time: 60 }]]);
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
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ id: 'join-required', variant: 'error' }));

    act(() => useYouTubeStore.setState({ room }));
    await actions.handleAddVideoToQueue(song);
    expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'toast.alreadyInQueue', variant: 'warning' }));
    expect(send).not.toHaveBeenCalled();
});
