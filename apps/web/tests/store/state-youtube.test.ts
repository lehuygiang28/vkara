// @vitest-environment happy-dom

import { ErrorCode, normalizePersistedRoom, type ServerMessage } from '@vkara/room';
import type { YouTubeVideo } from '@vkara/youtube';
import { afterEach, expect, it, vi } from 'vitest';

import { useActionFeedbackStore } from '@/store/action-feedback-store';
import { useRoomRejoinSecretStore } from '@/store/roomRejoinSecretStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const youtube = useYouTubeStore.getState;
const secrets = useRoomRejoinSecretStore.getState;
const error = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error } }));

function receive(message: ServerMessage) {
    youtube().handleServerMessage(message, (key) => key, { isTvLayout: true });
}

afterEach(() => {
    useYouTubeStore.setState(useYouTubeStore.getInitialState(), true);
    secrets().resetForTests();
    useActionFeedbackStore.getState().dismiss();
    error.mockReset();
    localStorage.clear();
});

it('updates playback and queue history within a room but does not synthesize a room from a local action', () => {
    const first: YouTubeVideo = {
        id: 'first',
        title: 'First',
        type: 'video',
        url: 'https://www.youtube.com/watch?v=first',
        duration: 60,
        duration_formatted: '1:00',
        uploadedAt: '',
        views: 0,
        channels: [],
        thumbnails: [],
    };
    const second = { ...first, id: 'second', title: 'Second' };
    youtube().addVideo(first);
    youtube().removeVideo(first.id);
    youtube().playNow(first);
    youtube().nextVideo();
    youtube().setIsPlaying(true);
    expect(youtube().room).toBeNull();

    const room = normalizePersistedRoom({ id: '1234' });
    if (!room) throw new Error('Expected a room fixture');
    youtube().setRoom(room);
    youtube().addVideo(first);
    youtube().addVideo(second);
    youtube().playNow(first);
    expect(youtube().room).toMatchObject({
        playingNow: first,
        videoQueue: [second],
        historyQueue: [],
        isPlaying: true,
    });
    youtube().nextVideo();
    expect(youtube().room).toMatchObject({
        playingNow: second,
        videoQueue: [],
        historyQueue: [first],
        isPlaying: true,
    });
    youtube().nextVideo();
    youtube().nextVideo();
    expect(youtube().room).toMatchObject({
        playingNow: null,
        historyQueue: [second, first],
        isPlaying: false,
    });
});

it('routes protocol failures to a remote toast or TV lobby without replacing the failure with a status update', () => {
    const room = normalizePersistedRoom({ id: '1234' });
    if (!room) throw new Error('Expected a room fixture');
    youtube().setRoom(room);
    youtube().handleServerMessage({ type: 'errorWithCode', code: ErrorCode.NOT_HOST }, String);
    expect(error).toHaveBeenCalledWith('notHost', expect.objectContaining({ id: 'not-host' }));
    expect(youtube().room?.id).toBe(room.id);
    receive({ type: 'errorWithCode', code: ErrorCode.ALREADY_IN_QUEUE });
    expect(useActionFeedbackStore.getState()).toMatchObject({
        title: 'alreadyInQueue',
        variant: 'warning',
    });
    receive({ type: 'errorWithCode', code: ErrorCode.VIDEO_NOT_EMBEDDABLE });
    expect(error).toHaveBeenLastCalledWith(
        'videoNotEmbeddable',
        expect.objectContaining({ id: 'video-not-embeddable' }),
    );
    receive({ type: 'errorWithCode', code: ErrorCode.ROOM_NOT_FOUND });
    expect(youtube()).toMatchObject({
        room: null,
        tvSuppressAutoCreate: true,
        tvLobbyBanner: { title: 'roomNotFound' },
    });
    receive({ type: 'errorWithCode', code: ErrorCode.NOT_IN_ROOM });
    expect(youtube().tvLobbyBanner?.title).toBe('roomNotFound');
    expect(error).toHaveBeenCalledTimes(2);
});

it('rehydrates a legacy room as a cold session without restoring a URL layout override', async () => {
    localStorage.setItem(
        'youtubeStore',
        JSON.stringify({
            version: 1,
            state: {
                wsId: 'previous-socket',
                participantId: 'old-seat',
                volume: 42,
                currentTab: 'history',
                layoutMode: 'player',
                layoutModeSource: 'url',
                tvSuppressAutoCreate: true,
                tvLobbyBanner: { title: 'Old failure', description: '' },
                room: {
                    id: 'legacy-room',
                    hasPassword: true,
                    isPlaying: true,
                    currentTime: 99,
                    playingNow: { id: 'old-track' },
                    videoQueue: [{ id: 'queued-track' }],
                },
            },
        }),
    );

    await useYouTubeStore.persist.rehydrate();

    expect(youtube()).toMatchObject({
        wsId: 'previous-socket',
        participantId: null,
        volume: 42,
        currentTab: 'history',
        layoutMode: 'remote',
        layoutModeSource: 'auto',
        tvLobbyBanner: null,
        tvSuppressAutoCreate: false,
        room: {
            id: 'legacy-room',
            hasPassword: true,
            currentTime: 0,
            isPlaying: false,
            playingNow: null,
            videoQueue: [],
        },
    });
    youtube().applyAutoLayoutMode('both');
    expect(youtube().layoutMode).toBe('both');
});

it.each([1, 2])('restores a saved manual layout from persistence version %s without requiring playback fields', async (version) => {
    youtube().setVolume(31);
    youtube().setCurrentTab('queue');
    localStorage.setItem('youtube-storage', JSON.stringify({
        version,
        state: { layoutModeSource: 'user', layoutMode: 'both' },
    }));
    await useYouTubeStore.persist.rehydrate();
    youtube().applyAutoLayoutMode('remote');
    expect(youtube()).toMatchObject({
        layoutModeSource: 'user', layoutMode: 'both', volume: 31, currentTab: 'queue', room: null,
    });
});

it('keeps the TV rejoinable on a transient error but clears the stale room on a fatal error', async () => {
    const room = normalizePersistedRoom({ id: 'living-room', hasPassword: true });
    if (!room) throw new Error('Expected a room fixture');
    secrets().stashPendingPassword('other-password');
    secrets().commitPassword('other-room');
    secrets().stashPendingPassword('old-password');
    receive({ type: 'roomJoined', room, yourId: 'socket', yourParticipantId: 'seat' });

    receive({ type: 'errorWithCode', code: ErrorCode.NOT_IN_ROOM });
    expect(youtube()).toMatchObject({
        room: { id: 'living-room' },
        tvLobbyBanner: null,
        tvSuppressAutoCreate: false,
    });
    expect(secrets().resolvePassword('living-room')).toBe('old-password');

    receive({ type: 'errorWithCode', code: ErrorCode.INCORRECT_PASSWORD });
    expect(youtube()).toMatchObject({
        room: null,
        tvSuppressAutoCreate: true,
        tvLobbyBanner: {
            title: 'incorrectPassword',
            description: 'incorrectPasswordDescription',
        },
    });
    expect(secrets().resolvePassword('living-room')).toBeUndefined();
    expect(secrets().resolvePassword('other-room')).toBe('other-password');
    await useYouTubeStore.persist.rehydrate();
    expect(youtube().room).toBeNull();
});
