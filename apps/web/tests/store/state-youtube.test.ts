// @vitest-environment happy-dom

import { ErrorCode, normalizePersistedRoom, type ServerMessage } from '@vkara/room';
import { afterEach, expect, it } from 'vitest';

import { useRoomRejoinSecretStore } from '@/store/roomRejoinSecretStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const youtube = useYouTubeStore.getState;
const secrets = useRoomRejoinSecretStore.getState;

function receive(message: ServerMessage) {
    youtube().handleServerMessage(message, (key) => key, { isTvLayout: true });
}

afterEach(() => {
    useYouTubeStore.setState(useYouTubeStore.getInitialState(), true);
    secrets().resetForTests();
    localStorage.clear();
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
