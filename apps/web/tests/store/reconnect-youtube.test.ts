// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { ErrorCode, type ServerMessage } from '@vkara/room';
import { createTestRoom } from '../../../../packages/room/tests/fixtures/room';
import type { YouTubeVideo } from '@vkara/youtube';
import { toast } from 'sonner';
import { resetPlaybackSyncForTests } from '@/lib/youtube-playback-sync';
import { useActionFeedbackStore } from '@/store/action-feedback-store';
import { useRoomRejoinSecretStore } from '@/store/roomRejoinSecretStore';
import { useRoomSettingsStore } from '@/store/roomSettingsStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const youtube = useYouTubeStore.getState;
const secrets = useRoomRejoinSecretStore.getState;
const room = createTestRoom({ id: '1234', currentTime: 42, volume: 27, isPlaying: true });
const otherRoom = createTestRoom({ id: '5678' });
const storageKey = 'youtube-storage';

function receive(message: ServerMessage, isTvLayout = false) {
    youtube().handleServerMessage(message, (key) => key, { isTvLayout });
}

afterEach(() => {
    resetPlaybackSyncForTests();
    useActionFeedbackStore.getState().dismiss();
    useActionFeedbackStore.setState(useActionFeedbackStore.getInitialState());
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    useRoomSettingsStore.getState().resetState();
    secrets().resetForTests();
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
});

it.each([
    {
        code: ErrorCode.ROOM_NOT_FOUND,
        id: 'room-not-found',
        title: 'roomNotFound',
        description: 'roomNotFoundDescription',
    },
    {
        code: ErrorCode.REJOIN_ROOM_NOT_FOUND,
        id: 'room-not-found',
        title: 'roomNotFound',
        description: 'roomNotFoundDescription',
    },
    {
        code: ErrorCode.INCORRECT_PASSWORD,
        id: 'incorrect-password',
        title: 'incorrectPassword',
        description: 'incorrectPasswordDescription',
    },
    {
        code: ErrorCode.ROOM_LOCKED,
        id: 'room-locked',
        title: 'roomLocked',
        description: 'roomLockedJoinDescription',
    },
])(
    'drops only the failed room and reports $code on remote and TV',
    async ({ code, id, title, description }) => {
        const notify = vi.spyOn(toast, 'error').mockImplementation(() => id);
        secrets().stashPendingPassword('unrelated');
        secrets().commitPassword(otherRoom.id);

        for (const isTvLayout of [false, true]) {
            notify.mockClear();
            secrets().stashPendingPassword('old');
            receive({ type: 'roomJoined', room, yourId: 'connection' }, isTvLayout);
            receive({ type: 'errorWithCode', code }, isTvLayout);
            expect(youtube()).toMatchObject({
                room: null,
                player: null,
                tvSuppressAutoCreate: isTvLayout,
            });
            expect(secrets().resolvePassword(room.id)).toBeUndefined();
            expect(secrets().resolvePassword(otherRoom.id)).toBe('unrelated');
            if (isTvLayout) {
                expect(youtube().tvLobbyBanner).toEqual({ title, description });
                expect(notify).not.toHaveBeenCalled();
            } else {
                expect(notify).toHaveBeenCalledWith(
                    title,
                    expect.objectContaining({ id, description }),
                );
            }

            await useYouTubeStore.persist.rehydrate();
            expect(youtube()).toMatchObject({
                room: null,
                tvLobbyBanner: null,
                tvSuppressAutoCreate: false,
            });
        }
    },
);

it('shows a remote closure, but never restores the closed room on hydration', async () => {
    const notify = vi.spyOn(toast, 'error').mockImplementation(() => 'room-closed');
    secrets().stashPendingPassword('old');
    receive({ type: 'roomJoined', room, yourId: 'connection', yourParticipantId: 'remote' });
    receive({ type: 'roomClosed', reason: 'closed', roomId: room.id });
    expect(notify).toHaveBeenCalledWith(
        'roomClosed',
        expect.objectContaining({ id: 'room-closed' }),
    );
    expect(secrets().resolvePassword(room.id)).toBeUndefined();
    await useYouTubeStore.persist.rehydrate();
    expect(youtube()).toMatchObject({ room: null, participantId: null });
});

it('keeps a live room when resumption is pending or an unrelated command is refused', () => {
    const notify = vi.spyOn(toast, 'error').mockImplementation(() => 'not-host');
    youtube().setRoom(room);
    receive({ type: 'errorWithCode', code: ErrorCode.NOT_IN_ROOM });
    receive({ type: 'errorWithCode', code: ErrorCode.RESUME_RATE_LIMITED });
    expect(notify).not.toHaveBeenCalled();
    receive({ type: 'errorWithCode', code: ErrorCode.NOT_HOST });
    expect(notify).toHaveBeenCalledWith('notHost', expect.objectContaining({ id: 'not-host' }));
    receive({ type: 'errorWithCode', code: ErrorCode.VIDEO_NOT_EMBEDDABLE });
    expect(notify).toHaveBeenCalledWith(
        'videoNotEmbeddable',
        expect.objectContaining({ id: 'video-not-embeddable' }),
    );
    receive({ type: 'errorWithCode', code: ErrorCode.ALREADY_IN_QUEUE });
    expect(useActionFeedbackStore.getState()).toMatchObject({
        visible: true,
        title: 'alreadyInQueue',
        variant: 'warning',
    });
    expect(youtube().room?.id).toBe(room.id);
});

it('rehydrates legacy identity without playback, then persists only the newly admitted room', async () => {
    localStorage.setItem(
        storageKey,
        JSON.stringify({
            version: 1,
            state: {
                room,
                layoutMode: 'player',
                layoutModeSource: 'user',
                wsId: 'old-transport',
                volume: 45,
                currentTab: 'history',
            },
        }),
    );
    await useYouTubeStore.persist.rehydrate();
    expect(youtube()).toMatchObject({
        room: { id: room.id, currentTime: 0, isPlaying: false },
        layoutMode: 'player',
        layoutModeSource: 'user',
        wsId: 'old-transport',
        volume: 45,
        currentTab: 'history',
    });

    receive(
        {
            type: 'roomJoined',
            room: { ...otherRoom, currentTime: 33, isPlaying: true },
            yourId: 'new-transport',
        },
        true,
    );
    receive({ type: 'roomUpdate', room });
    expect(youtube().room).toMatchObject({ id: otherRoom.id, currentTime: 33, isPlaying: true });
    await useYouTubeStore.persist.rehydrate();
    expect(youtube()).toMatchObject({
        room: { id: otherRoom.id, currentTime: 0, isPlaying: false },
        wsId: 'new-transport',
    });
});

it('keeps reconnect progress and errors out of the persisted session', () => {
    youtube().setRoom(room);
    youtube().setWsId('last-transport');
    youtube().setIsLoading(true);
    youtube().setError('Connection interrupted');
    expect(youtube()).toMatchObject({ isLoading: true, error: 'Connection interrupted' });
    const saved = localStorage.getItem(storageKey);
    if (!saved) throw new Error('Expected a persisted session');
    expect(JSON.parse(saved)).toMatchObject({
        state: { wsId: 'last-transport', room: { id: room.id }, isLoading: false, error: null },
    });
});

it('re-derives the layout from the viewport when a saved TV preference returns to auto', async () => {
    youtube().setLayoutMode('player');
    youtube().enableAutoLayoutMode();
    const saved = localStorage.getItem(storageKey);
    if (!saved) throw new Error('Expected a persisted layout preference');
    youtube().setLayoutMode('remote');
    localStorage.setItem(storageKey, saved);
    await useYouTubeStore.persist.rehydrate();
    expect(youtube()).toMatchObject({ layoutMode: 'remote', layoutModeSource: 'auto' });
});

it('keeps the new song timeline when stale playback events arrive after admission', () => {
    const track: YouTubeVideo = {
        id: 'new-song',
        title: 'New song',
        url: 'https://www.youtube.com/watch?v=new-song',
        type: 'video',
        duration: 180,
        duration_formatted: '3:00',
        uploadedAt: '',
        views: 0,
        channels: [],
        thumbnails: [],
    };
    receive(
        { type: 'roomJoined', room: { ...room, playingNow: track }, yourId: 'replacement' },
        true,
    );
    receive({ type: 'currentTimeChanged', videoId: 'old-song', currentTime: 120 }, true);
    receive({ type: 'tiktokPhotoIndexChanged', videoId: 'old-song', index: 4, maxIndex: 5 }, true);
    expect(youtube().room).toMatchObject({ currentTime: 42, tiktokPhotoIndex: 0 });
    receive({ type: 'currentTimeChanged', videoId: track.id, currentTime: 50, observation: { playbackEpoch: 0, revision: 0 } }, true);
    receive({ type: 'tiktokPhotoIndexChanged', videoId: track.id, index: 1, maxIndex: 5 }, true);
    receive({ type: 'pause' }, true);
    expect(youtube().room).toMatchObject({
        currentTime: 50,
        isPlaying: false,
        tiktokPhotoIndex: 1,
    });
    receive({ type: 'play' }, true);
    receive({ type: 'volumeChanged', volume: 200 }, true);
    expect(youtube().room?.isPlaying).toBe(true);
    expect(youtube().volume).toBe(100);
});

it('does not revive a lost room when delayed playback updates arrive in the TV lobby', () => {
    youtube().setRoom(room);
    receive({ type: 'roomNotFound' }, true);
    receive({ type: 'roomUpdate', room }, true);
    receive({ type: 'currentTimeChanged', currentTime: 45, videoId: null }, true);
    receive({ type: 'tiktokPhotoIndexChanged', index: 1, maxIndex: 5, videoId: null }, true);
    receive({ type: 'play' }, true);
    receive({ type: 'pause' }, true);
    receive({ type: 'replay' }, true);
    expect(youtube()).toMatchObject({
        room: null,
        tvSuppressAutoCreate: true,
        tvLobbyBanner: { title: 'roomNotFound' },
    });
});
