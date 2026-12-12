import { normalizePersistedRoom, type ServerMessage } from '@vkara/room';
import type { YouTubeVideo } from '@vkara/youtube';
import { afterEach, expect, it, vi } from 'vitest';

import {
    markServerPlaybackCommand,
    markUserSeekTarget,
    resetPlaybackSyncForTests,
    shouldSuppressPlaybackBroadcast,
} from '@/lib/youtube-playback-sync';
import { beginVolumeGesture, endVolumeGesture, resetVolumeRemoteSyncForTests } from '@/lib/remote-gesture-sync';
import { useRoomRejoinSecretStore } from '@/store/roomRejoinSecretStore';
import { useRoomSettingsStore } from '@/store/roomSettingsStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const state = useYouTubeStore.getState;
const room = normalizePersistedRoom({ id: 'living-room', lastActivity: 1 })!;
const song: YouTubeVideo = {
    id: 'one', title: 'One', url: 'https://www.youtube.com/watch?v=one', type: 'video',
    duration: 60, duration_formatted: '1:00', uploadedAt: '', views: 0, channels: [], thumbnails: [],
};

function receive(message: ServerMessage) {
    state().handleServerMessage(message, (key) => key, { isTvLayout: true });
}

afterEach(() => {
    vi.unstubAllGlobals();
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    useRoomSettingsStore.getState().resetState();
    useRoomRejoinSecretStore.getState().resetForTests();
    resetPlaybackSyncForTests();
    resetVolumeRemoteSyncForTests();
});

it.each([36, 28])('updates the room anchor without seeking a TV playing at %is', (liveTime) => {
    const active = { ...room, playingNow: song, currentTime: 32 };
    state().setRoom(active);
    const player = { getPlayerState: () => 1, getCurrentTime: () => liveTime, seekTo: vi.fn() };
    state().setPlayer(player as unknown as YT.Player);
    receive({ type: 'currentTimeChanged', videoId: song.id, currentTime: 33 });
    expect(player.seekTo).not.toHaveBeenCalled();
    expect(state().room?.currentTime).toBe(33);
});

it('ignores duplicate, backward, and untagged or mismatched passive anchors without clearing suppression', () => {
    state().setRoom({ ...room, playingNow: song, currentTime: 32 });
    const original = state().room;
    const player = { getCurrentTime: vi.fn(() => 35), seekTo: vi.fn() };
    state().setPlayer(player as unknown as YT.Player);
    markServerPlaybackCommand();

    receive({ type: 'currentTimeChanged', videoId: song.id, currentTime: 32 });
    receive({ type: 'currentTimeChanged', videoId: song.id, currentTime: 15 });
    receive({ type: 'currentTimeChanged', videoId: 'old-track', currentTime: 45 });
    receive({ type: 'currentTimeChanged', videoId: null, currentTime: 46 });
    expect(state().room).toBe(original);

    receive({ type: 'currentTimeChanged', videoId: song.id, currentTime: 38 });
    expect(state().room?.currentTime).toBe(38);
    expect(player.getCurrentTime).not.toHaveBeenCalled();
    expect(player.seekTo).not.toHaveBeenCalled();
    expect(shouldSuppressPlaybackBroadcast()).toBe(true);
});

it.each([{ from: 0, to: 95 }, { from: 90, to: 1 }, { from: 1, to: 0 }])(
    'applies an explicit remote seek from $from to $to seconds',
    ({ from, to }) => {
        const player = { seekTo: vi.fn() };
        state().setRoom({ ...room, playingNow: { ...song, duration: 120 }, currentTime: from });
        state().setPlayer(player as unknown as YT.Player);
        markServerPlaybackCommand();

        receive({ type: 'playbackSeeked', videoId: 'old-track', currentTime: 3, sender: 'remote' });
        expect(player.seekTo).not.toHaveBeenCalled();
        receive({ type: 'playbackSeeked', videoId: song.id, currentTime: to, sender: 'remote' });
        expect(player.seekTo).toHaveBeenCalledExactlyOnceWith(to, true);
        expect(state().room?.currentTime).toBe(to);
    },
);

it('acknowledges only the current local seek echo without moving the TV again', () => {
    const player = { seekTo: vi.fn() };
    state().setRoom({ ...room, playingNow: song, currentTime: 30 });
    state().setPlayer(player as unknown as YT.Player);
    state().setWsId('tv');
    markUserSeekTarget(30);

    receive({ type: 'playbackSeeked', videoId: song.id, currentTime: 29, sender: 'tv' });
    expect(state().room?.currentTime).toBe(30);
    expect(shouldSuppressPlaybackBroadcast()).toBe(true);

    receive({ type: 'playbackSeeked', videoId: song.id, currentTime: 30, sender: 'tv' });
    expect(player.seekTo).not.toHaveBeenCalled();
    expect(shouldSuppressPlaybackBroadcast()).toBe(false);
});

it('does not drop remote seeks while a local seek is pending', () => {
    const player = { seekTo: vi.fn() };
    state().setRoom({ ...room, playingNow: song, currentTime: 40 });
    state().setPlayer(player as unknown as YT.Player);
    state().setWsId('tv');
    markUserSeekTarget(40);

    receive({ type: 'playbackSeeked', videoId: song.id, currentTime: 3, sender: 'remote' });
    expect(state().room?.currentTime).toBe(3);
    receive({ type: 'playbackSeeked', videoId: song.id, currentTime: 40, sender: 'tv' });
    expect(player.seekTo.mock.calls).toEqual([[3, true], [40, true]]);
    expect(state().room?.currentTime).toBe(40);
    expect(shouldSuppressPlaybackBroadcast()).toBe(false);
});

it('accepts idle and active snapshots in sequence and ignores a late snapshot after leaving', () => {
    state().setRoom(room);
    const playing = { ...room, playingNow: song, isPlaying: true };
    receive({ type: 'roomUpdate', room: playing });
    expect(state().room?.playingNow?.id).toBe(song.id);
    receive({ type: 'roomUpdate', room });
    expect(state().room?.playingNow).toBeNull();
    receive({ type: 'leftRoom' });
    receive({ type: 'roomUpdate', room: playing });
    expect(state().room).toBeNull();
});

it('rejects an old volume echo during and after a drag, then applies the acknowledged value', () => {
    const player = { setVolume: vi.fn() };
    state().setPlayer(player as unknown as YT.Player);
    state().setVolume(30);
    beginVolumeGesture(30);
    receive({ type: 'volumeChanged', volume: 45 });
    endVolumeGesture(70);
    receive({ type: 'volumeChanged', volume: 30 });
    expect(state().volume).toBe(30);
    expect(player.setVolume).not.toHaveBeenCalled();

    receive({ type: 'volumeChanged', volume: 70 });
    expect(state().volume).toBe(70);
    expect(player.setVolume).toHaveBeenCalledExactlyOnceWith(70);
});

it('commits the join secret, clears the join form and restores room volume on the TV', () => {
    const form = useRoomSettingsStore.getState();
    form.setJoinRoomId(room.id);
    form.setJoinRoomPassword('pass');
    form.setShowJoinPassword(true);
    form.setShowJoinRoom(true);
    useRoomRejoinSecretStore.getState().stashPendingPassword('pass');
    useYouTubeStore.setState({ tvLobbyBanner: { title: 'Previous failure', description: '' } });
    const player = { setVolume: vi.fn() };
    state().setPlayer(player as unknown as YT.Player);

    receive({ type: 'roomJoined', room: { ...room, volume: 27 }, yourId: 'ws', yourParticipantId: 'tv' });

    expect(state()).toMatchObject({ room: { id: room.id }, wsId: 'ws', participantId: 'tv', volume: 27, tvLobbyBanner: null });
    expect(player.setVolume).toHaveBeenCalledWith(27);
    expect(useRoomSettingsStore.getState()).toMatchObject({ joinRoomId: '', joinRoomPassword: '', showJoinPassword: false, showJoinRoom: false });
    expect(useRoomRejoinSecretStore.getState().secrets).toEqual({ [room.id]: 'pass' });
});

it.each([{ type: 'leftRoom' }, { type: 'roomClosed', reason: 'closed' }, { type: 'kicked', reason: 'removed' }] as const)(
    '$type forgets the room secret and keeps the TV in the lobby', (message) => {
        useRoomRejoinSecretStore.getState().stashPendingPassword('secret');
        receive({ type: 'roomJoined', room, yourId: 'ws', yourParticipantId: 'tv' });
        state().setPlayer({} as YT.Player);
        receive(message);
        expect(state()).toMatchObject({ room: null, player: null, participantId: null, tvSuppressAutoCreate: true });
        expect(useRoomRejoinSecretStore.getState().resolvePassword(room.id)).toBeUndefined();
        if (message.type === 'kicked') {
            expect(state().tvLobbyBanner).toEqual({ title: 'kicked', description: 'kickedDescription' });
        }
    },
);

it('ignores foreign room snapshots but pauses the current track when its room pauses', () => {
    vi.stubGlobal('YT', { PlayerState: { PLAYING: 1, PAUSED: 2 } });
    const playing = { ...room, playingNow: song, isPlaying: true };
    const player = { getPlayerState: () => 1, pauseVideo: vi.fn() };
    state().setRoom(playing);
    state().setPlayer(player as unknown as YT.Player);
    receive({ type: 'roomUpdate', room: { ...playing, id: 'other', isPlaying: false } });
    expect(state().room).toMatchObject({ id: room.id, isPlaying: true });
    expect(player.pauseVideo).not.toHaveBeenCalled();
    receive({ type: 'roomUpdate', room: { ...playing, isPlaying: false } });
    expect(state().room?.isPlaying).toBe(false);
    expect(player.pauseVideo).toHaveBeenCalledOnce();
});

it('replay rewinds the embed and resumes the paused room clock', () => {
    const player = { seekTo: vi.fn() };
    state().setRoom({ ...room, playingNow: song, currentTime: 32, isPlaying: false });
    state().setPlayer(player as unknown as YT.Player);
    markUserSeekTarget(0);
    receive({ type: 'replay' });
    expect(player.seekTo).toHaveBeenCalledWith(0, true);
    expect(state().room).toMatchObject({ currentTime: 0, playingNow: song, isPlaying: true });
    expect(shouldSuppressPlaybackBroadcast()).toBe(false);
});

it('plays a queued selection immediately, advances in order, and stops with newest history first', () => {
    const next = { ...song, id: 'two' };
    const selected = { ...song, id: 'three' };
    state().setRoom({ ...room, playingNow: song, currentTime: 23 });
    state().addVideo(next);
    state().addVideo(selected);
    state().playNow(selected);
    expect(state().room).toMatchObject({ playingNow: selected, videoQueue: [next], historyQueue: [song], currentTime: 0, isPlaying: true });
    state().nextVideo();
    expect(state().room).toMatchObject({ playingNow: next, videoQueue: [], historyQueue: [selected, song], isPlaying: true });
    state().nextVideo();
    expect(state().room).toMatchObject({ playingNow: null, videoQueue: [], historyQueue: [next, selected, song], isPlaying: false });
});
