import { normalizePersistedRoom, type PlaybackCommand, type ServerMessage } from '@vkara/room';
import type { YouTubeVideo } from '@vkara/youtube';
import { afterEach, expect, it, vi } from 'vitest';

import {
    markServerPlaybackCommand,
    markLocalPlaybackCommand,
    markPlaybackCommandSent,
    resetPlaybackSyncForTests,
    shouldSuppressPlaybackBroadcast,
} from '@/lib/youtube-playback-sync';
import { beginVolumeGesture, endVolumeGesture, resetVolumeRemoteSyncForTests } from '@/lib/remote-gesture-sync';
import { useRoomRejoinSecretStore } from '@/store/roomRejoinSecretStore';
import { useRoomSettingsStore } from '@/store/roomSettingsStore';
import { useYouTubeStore } from '@/store/youtubeStore';
import { handleTikTokPlayerMessage, navigateTikTokPhotoTo, registerTikTokIframe, resetTikTokPlaybackState } from '@/lib/tiktok-playback-sync';

const state = useYouTubeStore.getState;
const room = normalizePersistedRoom({ id: 'living-room', lastActivity: 1 })!;
const song: YouTubeVideo = {
    id: 'one', title: 'One', url: 'https://www.youtube.com/watch?v=one', type: 'video',
    duration: 60, duration_formatted: '1:00', uploadedAt: '', views: 0, channels: [], thumbnails: [],
};

function receive(message: ServerMessage) {
    state().handleServerMessage(message, (key) => key, { isTvLayout: true });
}

function seek(commandId: string, revision: number, currentTime: number, playbackEpoch = 1): PlaybackCommand {
    return { kind: 'seek', commandId, roomId: room.id, videoId: song.id, playbackEpoch, revision, currentTime };
}

function echo(command: PlaybackCommand) {
    receive({ type: 'playbackSeeked', videoId: command.videoId, currentTime: command.currentTime, sender: 'tv', command });
}

function setupRetainedPlayer() {
    vi.stubGlobal('YT', { PlayerState: { PLAYING: 1, PAUSED: 2 } });
    const player = { seekTo: vi.fn(), setVolume: vi.fn(), getPlayerState: () => 1 };
    const active = { ...room, playingNow: song, playbackEpoch: 1, currentTime: 30, isPlaying: true };
    state().setRoom(active);
    state().setPlayer(player as unknown as YT.Player);
    return { player, active };
}

function sentLocalCommand() {
    const id = markLocalPlaybackCommand('seek', 30, true);
    markPlaybackCommandSent(id);
    return id;
}

afterEach(() => {
    vi.unstubAllGlobals();
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    useRoomSettingsStore.getState().resetState();
    useRoomRejoinSecretStore.getState().resetForTests();
    resetPlaybackSyncForTests();
    resetVolumeRemoteSyncForTests();
    registerTikTokIframe(null);
    resetTikTokPlaybackState();
});

it.each([36, 28])('updates the room anchor without seeking a TV playing at %is', (liveTime) => {
    const active = { ...room, playingNow: song, currentTime: 32 };
    state().setRoom(active);
    const player = { getPlayerState: () => 1, getCurrentTime: () => liveTime, seekTo: vi.fn() };
    state().setPlayer(player as unknown as YT.Player);
    receive({ type: 'currentTimeChanged', videoId: song.id, currentTime: 33, observation: { playbackEpoch: 0, revision: 0 } });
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

    receive({ type: 'currentTimeChanged', videoId: song.id, currentTime: 38, observation: { playbackEpoch: 0, revision: 0 } });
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
        echo(seek('remote', 1, to, 0));
        expect(player.seekTo).toHaveBeenCalledExactlyOnceWith(to, true);
        expect(state().room?.currentTime).toBe(to);
    },
);

it('acknowledges only the latest of 30, 31, 30 without moving the TV again', () => {
    const { player } = setupRetainedPlayer();
    const [first, second, last] = [sentLocalCommand(), sentLocalCommand(), sentLocalCommand()];
    echo(seek(first, 1, 30));
    echo(seek(second, 2, 31));
    expect(state().room?.currentTime).toBe(30);
    expect(shouldSuppressPlaybackBroadcast()).toBe(true);

    echo(seek(last, 3, 30));
    echo(seek(second, 2, 31));
    echo(seek(last, 3, 30));
    expect(player.seekTo).not.toHaveBeenCalled();
    expect(shouldSuppressPlaybackBroadcast()).toBe(false);
});

const orderingSeed = 0x51ced004;

function* orderingCases() {
    let seed = orderingSeed;
    const next = (bound: number) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return (seed >>> 16) % bound;
    };
    for (let run = 0; run < 32; run++) {
        yield {
            label: `seed=0x${orderingSeed.toString(16)} run=${run}`,
            epoch: 2 + next(50),
            revision: 2 + next(50),
            target: 31 + next(28),
            noise: Array.from({ length: 8 }, () => next(4)),
        };
    }
}

it.each([...orderingCases()])('keeps the latest optimistic seek through delayed replay and stale traffic ($label)', ({ epoch, revision, target, noise }) => {
    const { player, active } = setupRetainedPlayer();
    state().setRoom({ ...active, playbackEpoch: epoch, currentTime: target });
    const firstId = markLocalPlaybackCommand('replay', 0, true);
    markPlaybackCommandSent(firstId);
    const lastId = markLocalPlaybackCommand('seek', target, true);
    markPlaybackCommandSent(lastId);
    const replay: PlaybackCommand = { ...seek(firstId, revision - 1, 0, epoch), kind: 'replay' };
    const latest = seek(lastId, revision, target, epoch);
    const staleTraffic = [
        // Even an exact local ID and a higher revision cannot acknowledge the wrong occurrence.
        () => echo(seek(lastId, revision + 1, 1, epoch - 1)),
        () => receive({ type: 'roomUpdate', room: { ...active, playbackEpoch: epoch - 1, currentTime: 1 } }),
        () => receive({ type: 'currentTimeChanged', videoId: song.id, currentTime: target + 1, observation: { playbackEpoch: epoch - 1, revision } }),
        () => receive({ type: 'replay', command: replay }),
    ];

    receive({ type: 'roomUpdate', room: { ...active, playbackEpoch: epoch, currentTime: 0, latestPlaybackCommand: replay } });
    receive({ type: 'replay', command: replay });
    for (const index of noise) {
        staleTraffic[index]();
        expect(state().room).toMatchObject({ playbackEpoch: epoch, currentTime: target });
        expect(shouldSuppressPlaybackBroadcast()).toBe(true);
    }
    // Same-occurrence observations are blocked while there is a local command in flight.
    receive({ type: 'currentTimeChanged', videoId: song.id, currentTime: target + 1, observation: { playbackEpoch: epoch, revision: revision - 1 } });
    expect(state().room?.currentTime).toBe(target);
    echo(latest);
    expect(shouldSuppressPlaybackBroadcast()).toBe(false);
    for (const index of noise) staleTraffic[index]();
    echo(latest);
    expect(state().room).toMatchObject({ playbackEpoch: epoch, latestPlaybackCommand: latest, currentTime: target });
    expect(player.seekTo).not.toHaveBeenCalled();
    receive({ type: 'currentTimeChanged', videoId: song.id, currentTime: target + 1, observation: { playbackEpoch: epoch, revision } });
    expect(state().room?.currentTime).toBe(target + 1);
});

it.each([...orderingCases()])('reconciles an interrupted seek on rejoin and rejects duplicate revisions ($label)', ({ epoch, revision, target, noise }) => {
    const { player, active } = setupRetainedPlayer();
    const occurrence = { ...active, playbackEpoch: epoch };
    const latest = seek('remote-latest', revision, target, epoch);
    state().setRoom({ ...occurrence, currentTime: target - 1 });
    receive({ type: 'roomJoined', room: occurrence, yourId: 'ws-1', yourParticipantId: 'before' });
    // A session change cancels an optimistic but unsent seek and restores the snapshot anchor.
    markLocalPlaybackCommand('seek', target - 1, true, 'before');
    receive({ type: 'roomJoined', room: occurrence, yourId: 'ws-2', yourParticipantId: 'after' });
    expect(player.seekTo.mock.calls).toEqual([[occurrence.currentTime, true]]);
    expect(shouldSuppressPlaybackBroadcast()).toBe(false);

    state().setPlayer(null);
    receive({ type: 'roomJoined', room: { ...occurrence, latestPlaybackCommand: latest }, yourId: 'ws-3', yourParticipantId: 'after' });
    state().setPlayer(player as unknown as YT.Player);
    expect(state().recoverPlaybackCommand()).toBe(true);
    expect(state().recoverPlaybackCommand()).toBe(false);
    const noiseEvents = [
        () => echo(latest),
        () => echo(seek('old-revision', revision - 1, 1, epoch)),
        () => echo(seek('old-occurrence', revision + 1, 1, epoch - 1)),
        () => receive({ type: 'roomUpdate', room: { ...occurrence, currentTime: 1 } }),
    ];
    for (const index of noise) noiseEvents[index]();
    expect(state().room?.currentTime).toBe(target);
    expect(player.seekTo.mock.calls).toEqual([[occurrence.currentTime, true], [target, true]]);

    const pending = markLocalPlaybackCommand('seek', target + 1, true, 'after');
    markPlaybackCommandSent(pending);
    receive({ type: 'roomUpdate', room: { ...occurrence, playbackEpoch: epoch + 1, currentTime: 0 } });
    echo(seek(pending, revision + 1, target + 1, epoch));
    expect(shouldSuppressPlaybackBroadcast()).toBe(false);
    expect(state().room).toMatchObject({ playbackEpoch: epoch + 1, currentTime: 0 });
    expect(player.seekTo.mock.calls).toEqual([[occurrence.currentTime, true], [target, true]]);
});

it('does not drop remote seeks while a local seek is pending', () => {
    const { player } = setupRetainedPlayer();
    const local = sentLocalCommand();

    echo(seek('remote', 1, 3));
    expect(state().room?.currentTime).toBe(3);
    echo(seek(local, 2, 40));
    expect(player.seekTo.mock.calls).toEqual([[3, true], [40, true]]);
    expect(state().room?.currentTime).toBe(40);
    expect(shouldSuppressPlaybackBroadcast()).toBe(false);
});

it.each([true, false])('reconciles a lost local echo on rejoin (snapshot confirms: %s)', (hasEcho) => {
    const { player, active } = setupRetainedPlayer();
    const command = seek(sentLocalCommand(), 1, 30);
    receive({ type: 'roomJoined', room: { ...active, currentTime: 45, latestPlaybackCommand: hasEcho ? command : null }, yourId: 'tv-new' });
    expect(shouldSuppressPlaybackBroadcast()).toBe(false);
    expect(player.seekTo.mock.calls).toEqual(hasEcho ? [] : [[45, true]]);
});

it('recovers just the latest missed explicit seek on rejoin and not a stale passive position', () => {
    const { player, active } = setupRetainedPlayer();
    echo(seek('seen', 1, 25));
    player.seekTo.mockClear();
    const latest = seek('missed', 3, 10);
    const snapshot = { ...active, currentTime: 55, latestPlaybackCommand: latest };
    receive({ type: 'roomUpdate', room: snapshot });
    expect(player.seekTo).not.toHaveBeenCalled();
    receive({ type: 'roomJoined', room: snapshot, yourId: 'tv-new' });
    expect(state().room?.currentTime).toBe(10);
    echo(seek('older', 2, 12));
    echo(latest);
    receive({ type: 'roomJoined', room: snapshot, yourId: 'tv-newer' });
    expect(player.seekTo).toHaveBeenCalledExactlyOnceWith(10, true);
});

it.each([true, false])('uses the snapshot anchor for a new occurrence of the same song (has command: %s)', (hasLatest) => {
    const { player, active } = setupRetainedPlayer();
    const latest = seek('second-occurrence', 1, 10, 2);
    receive({ type: 'roomJoined', room: { ...active, playbackEpoch: 2, currentTime: 45, latestPlaybackCommand: hasLatest ? latest : null }, yourId: 'tv-new' });
    echo(seek('old', 99, 42));
    if (hasLatest) echo(latest);
    expect(state().room?.currentTime).toBe(45);
    receive({ type: 'roomJoined', room: { ...active, playbackEpoch: 2, currentTime: 50, latestPlaybackCommand: hasLatest ? latest : null }, yourId: 'tv-newer' });
    expect(player.seekTo).toHaveBeenCalledExactlyOnceWith(45, true);
    expect(state().room?.currentTime).toBe(50);
});

it('does not rewind an optimistic replay when its room snapshot arrives before the echo', () => {
    const { player, active } = setupRetainedPlayer();
    const latest = { ...seek(sentLocalCommand(), 1, 0), kind: 'replay' as const };
    receive({ type: 'roomUpdate', room: { ...active, latestPlaybackCommand: latest } });
    receive({ type: 'replay', command: latest });
    expect(player.seekTo).not.toHaveBeenCalled();
    expect(shouldSuppressPlaybackBroadcast()).toBe(false);
});

it('applies a newer remote replay before a delayed local seek echo, after the replay snapshot', () => {
    const { active } = setupRetainedPlayer();
    const player = { seekTo: vi.fn(), playVideo: vi.fn(), getPlayerState: () => 2 };
    state().setRoom({ ...active, isPlaying: false });
    state().setPlayer(player as unknown as YT.Player);
    const localSeek = sentLocalCommand();
    const replay = { ...seek('later-replay', 2, 0), kind: 'replay' } as const;
    receive({ type: 'roomUpdate', room: { ...active, latestPlaybackCommand: replay, currentTime: 0 } });
    receive({ type: 'replay', command: replay });
    expect(state().room).toMatchObject({ isPlaying: true, currentTime: 0 });
    expect(player.playVideo).toHaveBeenCalledTimes(1);
    echo(seek(localSeek, 1, 30));
    expect(player.seekTo).toHaveBeenCalledExactlyOnceWith(0, true);
    expect(shouldSuppressPlaybackBroadcast()).toBe(false);
});

it('recovers a missed replay at zero once the player is ready', () => {
    const { active, player } = setupRetainedPlayer();
    state().setPlayer(null);
    const latest = { ...seek('missed', 2, 0), kind: 'replay' } as const;
    const snapshot = { ...active, currentTime: 12, latestPlaybackCommand: latest };
    receive({ type: 'roomJoined', room: snapshot, yourId: 'tv-new' });
    expect(state().playbackCommandSeen).toBeNull();
    state().setPlayer(player as unknown as YT.Player);
    expect(state().recoverPlaybackCommand()).toBe(true);
    expect(state().recoverPlaybackCommand()).toBe(false);
    receive({ type: 'roomJoined', room: snapshot, yourId: 'tv-newer' });
    expect(player.seekTo).toHaveBeenCalledExactlyOnceWith(0, true);
});

it('resets a retained TikTok carousel when recovering a missed replay', () => {
    const photo = { ...song, type: 'photo' as const, url: 'https://www.tiktok.com/@artist/photo/1234567890123456789' };
    const postMessage = vi.fn();
    registerTikTokIframe({ contentWindow: { postMessage } } as unknown as HTMLIFrameElement);
    handleTikTokPlayerMessage({ type: 'onPlayerReady', 'x-tiktok-player': true });
    handleTikTokPlayerMessage({ type: 'onImageChange', value: 3, 'x-tiktok-player': true });
    const active = { ...room, playingNow: photo, playbackEpoch: 1, tiktokPhotoIndex: 3 };
    state().setRoom(active);
    const latest = { ...seek('missed', 2, 0), kind: 'replay' } as const;
    receive({ type: 'roomJoined', room: { ...active, latestPlaybackCommand: latest, tiktokPhotoIndex: 0 }, yourId: 'tv-new' });
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'navigateTo', value: 0 }), '*');
});

it.each([true, false])('restores a retained TikTok carousel after an unconfirmed replay (reset observed: %s)', (observedReset) => {
    const photo = { ...song, type: 'photo' as const, url: 'https://www.tiktok.com/@artist/photo/1234567890123456789' };
    const postMessage = vi.fn();
    registerTikTokIframe({ contentWindow: { postMessage } } as unknown as HTMLIFrameElement);
    handleTikTokPlayerMessage({ type: 'onPlayerReady', 'x-tiktok-player': true });
    handleTikTokPlayerMessage({ type: 'onImageChange', value: 3, 'x-tiktok-player': true });
    navigateTikTokPhotoTo(0);
    if (observedReset) handleTikTokPlayerMessage({ type: 'onImageChange', value: 0, 'x-tiktok-player': true });
    const snapshot = { ...room, playingNow: photo, playbackEpoch: 1, currentTime: 12, tiktokPhotoIndex: 3 };
    state().setRoom({ ...snapshot, currentTime: 0, isPlaying: true });
    markPlaybackCommandSent(markLocalPlaybackCommand('replay', 0, true));
    postMessage.mockClear();

    receive({ type: 'roomJoined', room: snapshot, yourId: 'tv-new' });

    expect(state().room).toMatchObject({ currentTime: 12, isPlaying: false, tiktokPhotoIndex: 3 });
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'navigateTo', value: 3 }), '*');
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
    vi.stubGlobal('YT', { PlayerState: { PLAYING: 1, PAUSED: 2 } });
    const player = { seekTo: vi.fn(), getPlayerState: () => 2, playVideo: vi.fn() };
    state().setRoom({ ...room, playingNow: song, currentTime: 32, isPlaying: false });
    state().setPlayer(player as unknown as YT.Player);
    receive({ type: 'replay' });
    expect(player.seekTo).not.toHaveBeenCalled();
    receive({ type: 'replay', command: { ...seek('replay', 1, 0, 0), kind: 'replay' } });
    expect(player.seekTo).toHaveBeenCalledWith(0, true);
    expect(player.playVideo).toHaveBeenCalledOnce();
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
