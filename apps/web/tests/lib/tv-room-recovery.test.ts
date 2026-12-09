import { ErrorCode } from '@vkara/room';
import { createTestPersistedRoom } from '../../../../packages/room/tests/fixtures/room';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    planTvBootRoomSession,
    planTvInboundSessionEnd,
    planTvRejoinErrorResponse,
    buildTvLayoutCreateRoomMessage,
    buildTvRecoveryCreateRoomMessage,
    captureTvRoomSnapshot,
    clearTvBootCredentialsAfterExplicitLeave,
    clearTvRecoveryCredentials,
    findPersistedRoomIdFromResumeStorage,
    isTvLayoutMode,
    recoverTvRoom,
    resolveTvRecoveryPreferredRoomId,
    shouldDeferTvBootForInvite,
    shouldRecoverTvRoom,
} from '@/lib/tv-room-recovery';
import { useRoomRejoinSecretStore } from '@/store/roomRejoinSecretStore';

function createMapStorage(): Storage {
    const map = new Map<string, string>();
    return {
        get length() {
            return map.size;
        },
        clear() {
            map.clear();
        },
        getItem(key: string) {
            return map.get(key) ?? null;
        },
        key(index: number) {
            return [...map.keys()][index] ?? null;
        },
        removeItem(key: string) {
            map.delete(key);
        },
        setItem(key: string, value: string) {
            map.set(key, value);
        },
    } as Storage;
}

function installBrowserStorage(): void {
    const storage = createMapStorage();
    globalThis.localStorage = storage;
    globalThis.window = { localStorage: storage } as Window & typeof globalThis;
}

function uninstallBrowserStorage(): void {
    // @ts-expect-error test cleanup
    delete globalThis.window;
    // @ts-expect-error test cleanup
    delete globalThis.localStorage;
}

beforeEach(() => {
    installBrowserStorage();
});

afterEach(() => {
    useRoomRejoinSecretStore.getState().resetForTests();
    uninstallBrowserStorage();
});

describe('tv-room-recovery', () => {
    it('captures snapshot with previous room id', () => {
        const secrets = useRoomRejoinSecretStore.getState();
        secrets.stashPendingPassword('secret');
        secrets.commitPassword('5678');
        const snapshot = captureTvRoomSnapshot(
            createTestPersistedRoom({
                id: '5678',
                hasPassword: true,
                videoQueue: [{ id: 'a' } as never],
                historyQueue: [{ id: 'h' } as never],
                volume: 70,
                autoPlayNext: true,
            }),
        );

        expect(snapshot?.previousRoomId).toBe('5678');
        expect(snapshot?.password).toBe('secret');
        expect(snapshot?.restore.videoQueue).toHaveLength(1);
        expect(snapshot?.restore.autoPlayNext).toBe(true);
        expect(buildTvRecoveryCreateRoomMessage(snapshot!).preferredRoomId).toBe('5678');
        expect(buildTvRecoveryCreateRoomMessage(snapshot!)).not.toHaveProperty('password');
    });

    it('shouldRecoverTvRoom for REJOIN_ROOM_NOT_FOUND and RESUME_DENIED on TV only', () => {
        expect(
            shouldRecoverTvRoom('errorWithCode', ErrorCode.REJOIN_ROOM_NOT_FOUND, true, true),
        ).toBe(false);
        expect(shouldRecoverTvRoom('errorWithCode', ErrorCode.REJOIN_ROOM_NOT_FOUND, true)).toBe(
            true,
        );
        expect(shouldRecoverTvRoom('errorWithCode', ErrorCode.RESUME_DENIED, true)).toBe(true);
        expect(shouldRecoverTvRoom('errorWithCode', ErrorCode.RESUME_DENIED, false)).toBe(false);
        expect(shouldRecoverTvRoom('errorWithCode', ErrorCode.REJOIN_ROOM_NOT_FOUND, false)).toBe(
            false,
        );
        expect(shouldRecoverTvRoom('roomClosed', undefined, true)).toBe(false);
    });

    it('plans rejoin errors for TV recovery, remote sync, and lobby exits', () => {
        expect(planTvRejoinErrorResponse('errorWithCode', ErrorCode.REJOIN_ROOM_NOT_FOUND, true)).toBe(
            'recover',
        );
        expect(planTvRejoinErrorResponse('errorWithCode', ErrorCode.ROOM_NOT_FOUND, false)).toBe(
            'remote-sync-session',
        );
        expect(planTvRejoinErrorResponse('errorWithCode', ErrorCode.ROOM_LOCKED, true)).toBe(
            'tv-lobby',
        );
        expect(planTvRejoinErrorResponse('errorWithCode', ErrorCode.RESUME_DENIED, false)).toBe(
            'remote-clear-resume-denied',
        );
        expect(planTvRejoinErrorResponse('roomUpdate', ErrorCode.ROOM_NOT_FOUND, true)).toBe(
            'ignore',
        );
    });

    it('plans inbound session end messages and invite boot deferral', () => {
        expect(planTvInboundSessionEnd('roomClosed', true)).toBe('tv-lobby');
        expect(planTvInboundSessionEnd('roomClosed', false)).toBe('remote-clear');
        expect(planTvInboundSessionEnd('roomNotFound', false)).toBe('remote-room-not-found-sync');
        expect(planTvInboundSessionEnd('roomUpdate', true)).toBe('ignore');
        expect(shouldDeferTvBootForInvite(true, '1234', null)).toBe(true);
        expect(shouldDeferTvBootForInvite(true, '1234', '1234')).toBe(false);
    });

    it('stays idle when TV auto-create is suppressed or no layout hint exists', () => {
        expect(
            planTvBootRoomSession({
                roomId: null,
                isTvLayout: false,
                tvSuppressAutoCreate: false,
                hasResumeForRoom: () => false,
                storedResumeRoomId: undefined,
                roomSessionAlreadySynced: false,
            }),
        ).toEqual({ kind: 'idle' });
        expect(
            planTvBootRoomSession({
                roomId: null,
                isTvLayout: true,
                tvSuppressAutoCreate: true,
                hasResumeForRoom: () => false,
                storedResumeRoomId: undefined,
                roomSessionAlreadySynced: false,
            }),
        ).toEqual({ kind: 'idle' });
    });

    it('covers remote and already-synced TV boot paths', () => {
        expect(
            planTvBootRoomSession({
                roomId: '1234',
                isTvLayout: false,
                tvSuppressAutoCreate: false,
                hasResumeForRoom: () => false,
                storedResumeRoomId: undefined,
                roomSessionAlreadySynced: false,
            }),
        ).toEqual({ kind: 'remote-clear-missing-resume' });

        expect(
            planTvBootRoomSession({
                roomId: '1234',
                isTvLayout: true,
                tvSuppressAutoCreate: false,
                hasResumeForRoom: () => true,
                storedResumeRoomId: undefined,
                roomSessionAlreadySynced: true,
            }),
        ).toEqual({ kind: 'skip-session-synced' });

        expect(
            planTvBootRoomSession({
                roomId: null,
                isTvLayout: true,
                tvSuppressAutoCreate: false,
                hasResumeForRoom: () => false,
                storedResumeRoomId: '5555',
                roomSessionAlreadySynced: false,
            }),
        ).toEqual({ kind: 'recover-stored-room-id', roomId: '5555' });
    });

    it('does not recover for unrelated error codes on TV', () => {
        expect(shouldRecoverTvRoom('errorWithCode', ErrorCode.INCORRECT_PASSWORD, true)).toBe(
            false,
        );
        expect(shouldRecoverTvRoom('roomUpdate', undefined, true)).toBe(false);
    });

    it('returns null snapshot for invalid room', () => {
        expect(captureTvRoomSnapshot(null)).toBeNull();
        expect(captureTvRoomSnapshot({ id: '' } as never)).toBeNull();
    });

    it('isTvLayoutMode treats non-remote as TV', () => {
        expect(isTvLayoutMode('player')).toBe(true);
        expect(isTvLayoutMode('remote')).toBe(false);
    });

    it('findPersistedRoomIdFromResumeStorage reads resume key suffix', () => {
        localStorage.setItem('vkara-room-resume:9012', '{"token":"x"}');
        expect(findPersistedRoomIdFromResumeStorage()).toBe('9012');
    });

    it('findPersistedRoomIdFromResumeStorage prefers hinted id among multiple keys', () => {
        localStorage.setItem('vkara-room-resume:1000', '{}');
        localStorage.setItem('vkara-room-resume:2000', '{}');
        expect(findPersistedRoomIdFromResumeStorage('1000')).toBe('1000');
        expect(findPersistedRoomIdFromResumeStorage()).toBe('2000');
    });

    it('clearTvRecoveryCredentials drops stored rejoin secret', () => {
        const secrets = useRoomRejoinSecretStore.getState();
        secrets.stashPendingPassword('pw');
        secrets.commitPassword('1111');
        expect(secrets.resolvePassword('1111')).toBe('pw');
        clearTvRecoveryCredentials('1111');
        expect(secrets.resolvePassword('1111')).toBeUndefined();
    });

    it('recoverTvRoom sends preferred id with empty restore and no password', () => {
        const send = vi.fn();
        recoverTvRoom(send, null, { preferredRoomId: '2222' });
        expect(send).toHaveBeenCalledWith({
            type: 'createRoom',
            preferredRoomId: '2222',
            restore: expect.objectContaining({
                videoQueue: [],
                playingNow: null,
                isPlaying: false,
            }),
            isTvClient: true,
        });
        expect(send.mock.calls[0][0]).not.toHaveProperty('password');
    });

    it('plain recoverTvRoom create includes isTvClient', () => {
        const send = vi.fn();
        recoverTvRoom(send, null);
        expect(send).toHaveBeenCalledWith(buildTvLayoutCreateRoomMessage());
    });

    it('buildTvLayoutCreateRoomMessage always marks TV layout creates', () => {
        expect(buildTvLayoutCreateRoomMessage()).toEqual({ type: 'createRoom', isTvClient: true });
        expect(buildTvLayoutCreateRoomMessage({ password: 'secret' })).toEqual({
            type: 'createRoom',
            isTvClient: true,
            password: 'secret',
        });
    });

    it('resolveTvRecoveryPreferredRoomId uses pending rejoin when room is absent', () => {
        expect(resolveTvRecoveryPreferredRoomId(null, '6208')).toBe('6208');
        expect(resolveTvRecoveryPreferredRoomId(undefined, '6208')).toBe('6208');
        expect(resolveTvRecoveryPreferredRoomId('1111', '6208')).toBe('1111');
    });

    it('explicit leave clears resume so reload boot auto-creates instead of rejoin', () => {
        const resume = {
            participantId: '11111111-2222-4333-8444-555555555555',
            token: `${'a'.repeat(42)}A`,
            owner: true,
        };
        localStorage.setItem('vkara-room-resume:6208', JSON.stringify(resume));
        clearTvBootCredentialsAfterExplicitLeave('6208');
        expect(localStorage.getItem('vkara-room-resume:6208')).toBeNull();
        expect(
            planTvBootRoomSession({
                roomId: null,
                isTvLayout: true,
                tvSuppressAutoCreate: false,
                hasResumeForRoom: () => false,
                storedResumeRoomId: findPersistedRoomIdFromResumeStorage(),
                roomSessionAlreadySynced: false,
            }).kind,
        ).toBe('auto-create');
    });

    it('orphan resume key without leave still recovers preferred id', () => {
        localStorage.setItem(
            'vkara-room-resume:6208',
            JSON.stringify({
                participantId: '11111111-2222-4333-8444-555555555555',
                token: `${'a'.repeat(42)}A`,
                owner: true,
            }),
        );
        expect(
            planTvBootRoomSession({
                roomId: null,
                isTvLayout: true,
                tvSuppressAutoCreate: false,
                hasResumeForRoom: (id) => id === '6208',
                storedResumeRoomId: findPersistedRoomIdFromResumeStorage(),
                roomSessionAlreadySynced: false,
            }),
        ).toEqual({ kind: 'rejoin', roomId: '6208' });
    });

    it('orphan resume rejoin denial keeps preferred id on recovery create', () => {
        const send = vi.fn();
        const preferredRoomId = resolveTvRecoveryPreferredRoomId(null, '6208');
        recoverTvRoom(send, null, { preferredRoomId });
        expect(send).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'createRoom',
                preferredRoomId: '6208',
                restore: expect.objectContaining({ videoQueue: [] }),
                isTvClient: true,
            }),
        );
    });
});
