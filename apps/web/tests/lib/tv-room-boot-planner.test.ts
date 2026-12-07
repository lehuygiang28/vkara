import { ErrorCode } from '@vkara/room';
import { describe, expect, it } from 'vitest';

import {
    isTvLayoutMode,
    planTvBootRoomSession,
    planTvInboundSessionEnd,
    planTvRejoinErrorResponse,
    shouldDeferTvBootForInvite,
} from '@/lib/tv-room-recovery';

describe('tv-room boot planner', () => {
    it('defers boot for invite ?roomId= without active room', () => {
        expect(shouldDeferTvBootForInvite(true, '1234', null)).toBe(true);
        expect(shouldDeferTvBootForInvite(true, '1234', '9999')).toBe(false);
        expect(shouldDeferTvBootForInvite(false, '1234', null)).toBe(false);
    });

    it('invite join does not plan recover or auto-create', () => {
        expect(
            planTvBootRoomSession({
                roomId: null,
                isTvLayout: true,
                tvSuppressAutoCreate: false,
                hasResumeForRoom: () => false,
                storedResumeRoomId: undefined,
                roomSessionAlreadySynced: false,
            }).kind,
        ).toBe('auto-create');

        expect(shouldDeferTvBootForInvite(true, '5678', undefined)).toBe(true);
    });

    it('missing resume token recovers on TV instead of lobby idle', () => {
        const plan = planTvBootRoomSession({
            roomId: '1234',
            isTvLayout: true,
            tvSuppressAutoCreate: false,
            hasResumeForRoom: () => false,
            storedResumeRoomId: undefined,
            roomSessionAlreadySynced: false,
        });
        expect(plan).toEqual({ kind: 'recover-missing-resume' });
    });

    it('missing resume on remote clears room', () => {
        expect(
            planTvBootRoomSession({
                roomId: '1234',
                isTvLayout: false,
                tvSuppressAutoCreate: false,
                hasResumeForRoom: () => false,
                storedResumeRoomId: undefined,
                roomSessionAlreadySynced: false,
            }).kind,
        ).toBe('remote-clear-missing-resume');
    });

    it('no active room id leads to auto-create on TV', () => {
        expect(
            planTvBootRoomSession({
                roomId: null,
                isTvLayout: true,
                tvSuppressAutoCreate: false,
                hasResumeForRoom: () => false,
                storedResumeRoomId: undefined,
                roomSessionAlreadySynced: false,
            }).kind,
        ).toBe('auto-create');
    });

    it('stored resume key without active room recovers preferred id when credential missing', () => {
        expect(
            planTvBootRoomSession({
                roomId: null,
                isTvLayout: true,
                tvSuppressAutoCreate: false,
                hasResumeForRoom: () => false,
                storedResumeRoomId: '4321',
                roomSessionAlreadySynced: false,
            }),
        ).toEqual({ kind: 'recover-stored-room-id', roomId: '4321' });
    });

    it('stored resume key with valid credential rejoins instead of recovering', () => {
        expect(
            planTvBootRoomSession({
                roomId: null,
                isTvLayout: true,
                tvSuppressAutoCreate: false,
                hasResumeForRoom: (id) => id === '4321',
                storedResumeRoomId: '4321',
                roomSessionAlreadySynced: false,
            }),
        ).toEqual({ kind: 'rejoin', roomId: '4321' });
    });

    it('rejoin error planner recovers RESUME_DENIED on TV only', () => {
        expect(
            planTvRejoinErrorResponse('errorWithCode', ErrorCode.RESUME_DENIED, true),
        ).toBe('recover');
        expect(
            planTvRejoinErrorResponse('errorWithCode', ErrorCode.RESUME_DENIED, false),
        ).toBe('remote-clear-resume-denied');
        expect(
            planTvRejoinErrorResponse('errorWithCode', ErrorCode.REJOIN_ROOM_NOT_FOUND, true),
        ).toBe('recover');
    });

    it('invite rejoin does not auto-recover TV on RESUME_DENIED', () => {
        expect(
            planTvRejoinErrorResponse('errorWithCode', ErrorCode.RESUME_DENIED, true, true),
        ).toBe('tv-lobby');
    });

    it.each([
        ErrorCode.REJOIN_ROOM_NOT_FOUND,
        ErrorCode.ROOM_LOCKED,
        ErrorCode.INCORRECT_PASSWORD,
        ErrorCode.ROOM_NOT_FOUND,
    ] as const)('remote layout syncs session on %s', (code) => {
        expect(planTvRejoinErrorResponse('errorWithCode', code, false)).toBe(
            'remote-sync-session',
        );
    });

    it('fatal rejoin errors send TV to lobby', () => {
        expect(
            planTvRejoinErrorResponse('errorWithCode', ErrorCode.INCORRECT_PASSWORD, true),
        ).toBe('tv-lobby');
    });

    it('kick, leave and roomClosed go to TV lobby', () => {
        expect(planTvInboundSessionEnd('kicked', true)).toBe('tv-lobby');
        expect(planTvInboundSessionEnd('roomClosed', true)).toBe('tv-lobby');
        expect(planTvInboundSessionEnd('roomNotFound', true)).toBe('tv-lobby');
        expect(planTvInboundSessionEnd('kicked', false)).toBe('remote-clear');
        expect(planTvInboundSessionEnd('roomNotFound', false)).toBe(
            'remote-room-not-found-sync',
        );
    });

    it('kick and roomClosed reload paths still auto-create once resume storage is cleared', () => {
        const bootAfterSessionEnd = (storedResumeRoomId: string | undefined) =>
            planTvBootRoomSession({
                roomId: null,
                isTvLayout: true,
                tvSuppressAutoCreate: false,
                hasResumeForRoom: () => false,
                storedResumeRoomId,
                roomSessionAlreadySynced: false,
            }).kind;

        expect(bootAfterSessionEnd(undefined)).toBe('auto-create');
    });

    describe('layoutMode both vs remote (isTvLayout = mode !== remote)', () => {
        const bootBase = {
            tvSuppressAutoCreate: false,
            hasResumeForRoom: () => false,
            storedResumeRoomId: undefined as string | undefined,
            roomSessionAlreadySynced: false,
        };

        it('treats both and player like TV, not remote', () => {
            expect(isTvLayoutMode('both')).toBe(true);
            expect(isTvLayoutMode('player')).toBe(true);
            expect(isTvLayoutMode('remote')).toBe(false);
        });

        it('both: persisted id without resume token recovers', () => {
            expect(
                planTvBootRoomSession({
                    ...bootBase,
                    roomId: '6208',
                    isTvLayout: isTvLayoutMode('both'),
                }),
            ).toEqual({ kind: 'recover-missing-resume' });
        });

        it('both: RESUME_DENIED recovers', () => {
            expect(
                planTvRejoinErrorResponse(
                    'errorWithCode',
                    ErrorCode.RESUME_DENIED,
                    isTvLayoutMode('both'),
                ),
            ).toBe('recover');
        });

        it('both: no remembered room auto-creates', () => {
            expect(
                planTvBootRoomSession({
                    ...bootBase,
                    roomId: null,
                    isTvLayout: isTvLayoutMode('both'),
                }).kind,
            ).toBe('auto-create');
        });

        it('remote: persisted id without resume token clears (main parity)', () => {
            expect(
                planTvBootRoomSession({
                    ...bootBase,
                    roomId: '6208',
                    isTvLayout: isTvLayoutMode('remote'),
                }).kind,
            ).toBe('remote-clear-missing-resume');
        });

        it('remote: RESUME_DENIED clears room session (main parity)', () => {
            expect(
                planTvRejoinErrorResponse(
                    'errorWithCode',
                    ErrorCode.RESUME_DENIED,
                    isTvLayoutMode('remote'),
                ),
            ).toBe('remote-clear-resume-denied');
        });

        it('remote: no remembered room stays idle', () => {
            expect(
                planTvBootRoomSession({
                    ...bootBase,
                    roomId: null,
                    isTvLayout: isTvLayoutMode('remote'),
                }).kind,
            ).toBe('idle');
        });

        it('remote: RESUME_DENIED on fatal rejoin uses sync plan, not TV lobby', () => {
            expect(
                planTvRejoinErrorResponse(
                    'errorWithCode',
                    ErrorCode.REJOIN_ROOM_NOT_FOUND,
                    isTvLayoutMode('remote'),
                ),
            ).toBe('remote-sync-session');
        });
    });
});