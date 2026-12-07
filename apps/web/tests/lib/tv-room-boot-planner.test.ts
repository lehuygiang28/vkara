import { ErrorCode } from '@vkara/room';
import { describe, expect, it } from 'vitest';

import {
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
});