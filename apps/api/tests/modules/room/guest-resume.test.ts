import { describe, expect, it } from 'vitest';
import { wsClientMessageSchema } from '@vkara/validators/ws/client-message';
import { createTestRoom } from '../../../../../packages/room/tests/fixtures/room';
import type { Participant } from '@vkara/room';
import {
    anyActiveRemoteHostSeat,
    handOffRemoteHost,
    issueResumeCredential,
    promoteConnectedRemoteHostIfNone,
    remoteHostSeatIsActive,
    verifyResumeCredential,
    type StoredRoom,
} from '@/modules/room/guest-resume';
import { cleanUpRoomField } from '@/utils/common';

describe('room guest resume credentials', () => {
    it('keeps only a digest and verifies the original credential', () => {
        const { token, digest } = issueResumeCredential();
        expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(digest).toMatch(/^[a-f0-9]{64}$/);
        expect(digest).not.toContain(token);
        expect(verifyResumeCredential(digest, token)).toBe(true);
        expect(verifyResumeCredential(digest, issueResumeCredential().token)).toBe(false);
    });

    it('rejects malformed and missing state without throwing', () => {
        const { token, digest } = issueResumeCredential();
        expect(verifyResumeCredential(undefined, token)).toBe(false);
        expect(verifyResumeCredential('invalid', token)).toBe(false);
        expect(verifyResumeCredential(digest, 'invalid')).toBe(false);
        expect(verifyResumeCredential(digest, `${token}=`)).toBe(false);
    });

    it('keeps proof on the explicit resume path and out of public state', () => {
        const { token, digest } = issueResumeCredential();
        const participantId = 'b4377792-0cfe-4eaa-8eeb-7eaca22f9302';
        const frame = { id: '1', timestamp: 0, roomId: '1234', resume: { participantId, token } };
        expect(wsClientMessageSchema.parse({ ...frame, type: 'reJoinRoom' })).toMatchObject(frame);
        expect(wsClientMessageSchema.parse({ ...frame, type: 'joinRoom' })).not.toHaveProperty(
            'resume',
        );
        const room = cleanUpRoomField({
            ...createTestRoom({ id: '1234' }),
            guestSession: {
                instanceId: 'private-instance',
                tvBootstrapAvailable: true,
                seats: { [participantId]: { digest } },
            },
        });
        expect(room).not.toHaveProperty('guestSession');
        expect(JSON.stringify(room)).not.toContain(digest);
    });
});

describe('explicit remote host handoff', () => {
    const participant = (deviceId: string, overrides: Partial<Participant> = {}): Participant => ({
        deviceId,
        displayName: deviceId,
        role: 'member',
        joinedAt: 1,
        lastSeen: 1,
        connectionIds: [deviceId],
        isTvConnection: false,
        isAgent: false,
        ...overrides,
    });
    it('picks the earliest live human remote with a deterministic tie break', () => {
        const leaving = participant('host', { role: 'host' });
        const a = participant('a');
        const b = participant('b');
        const c = participant('c', { joinedAt: 2 });
        const tv = participant('tv', { joinedAt: 0, isTvConnection: true, role: 'host' });
        const agent = participant('agent', { joinedAt: 0, isAgent: true });
        const offline = participant('offline', { joinedAt: 0 });
        handOffRemoteHost(
            [leaving, b, c, tv, agent, offline, a],
            leaving,
            (id) => id !== 'offline',
        );
        expect(a.role).toBe('host');
        expect(b.role).toBe('member');
        expect(tv.role).toBe('host');
    });

    it('does not hand off without a departing remote host or when another remote host stays', () => {
        const remote = participant('remote');
        const host = participant('host', { role: 'host' });
        const other = participant('other', { role: 'host' });
        for (const departing of [
            undefined,
            remote,
            { ...host, isAgent: true },
            { ...host, isTvConnection: true },
        ]) {
            handOffRemoteHost([remote], departing, () => true);
            expect(remote.role).toBe('member');
        }
        handOffRemoteHost([remote, other], host, () => true);
        handOffRemoteHost([remote], host, () => false);
        expect(remote.role).toBe('member');
    });
});

describe('guest-session remote host seats', () => {
    const participant = (deviceId: string, overrides: Partial<Participant> = {}): Participant => ({
        deviceId,
        displayName: deviceId,
        role: 'member',
        joinedAt: 1,
        lastSeen: 1_000_000,
        connectionIds: [],
        isTvConnection: false,
        isAgent: false,
        ...overrides,
    });
    const guestRoom = (participants: Record<string, Participant>): StoredRoom => ({
        ...createTestRoom({ participants }),
        guestSession: { instanceId: 'inst', tvBootstrapAvailable: false, seats: {} },
    });

    it('remoteHostSeatIsActive counts live phone hosts but excludes TVs, agents, and members', () => {
        const host = participant('host', { role: 'host', connectionIds: ['live'] });
        const tv = participant('tv', { role: 'host', isTvConnection: true, connectionIds: ['live'] });
        const agent = participant('agent', { role: 'host', isAgent: true, connectionIds: ['live'] });
        const member = participant('member', { connectionIds: ['live'] });
        const room = guestRoom({ host, tv, agent, member });
        const isConnected = (id: string) => id === 'live';
        expect(remoteHostSeatIsActive(room, host, isConnected)).toBe(true);
        for (const excluded of [tv, agent, member]) {
            expect(remoteHostSeatIsActive(room, excluded, isConnected)).toBe(false);
        }
    });

    it('remoteHostSeatIsActive requires a seat for offline remotes', () => {
        const host = participant('host', { role: 'host', connectionIds: ['gone'] });
        const room = guestRoom({ host });
        expect(remoteHostSeatIsActive(room, host, () => false)).toBe(false);
        room.guestSession!.seats.host = { digest: 'd' };
        expect(remoteHostSeatIsActive(room, host, () => false)).toBe(true);
    });

    it('promoteConnectedRemoteHostIfNone picks the earliest live phone when no seat remains', () => {
        const a = participant('a', { connectionIds: ['a'], joinedAt: 4 });
        const b = participant('b', { connectionIds: ['b'], joinedAt: 5 });
        const tv = participant('tv', { isTvConnection: true, role: 'host', connectionIds: [] });
        const room = guestRoom({ a, b, tv });
        expect(
            promoteConnectedRemoteHostIfNone(room, [a, b, tv], (id) => id === 'a' || id === 'b'),
        ).toBe('a');
        expect(a.role).toBe('host');
        expect(anyActiveRemoteHostSeat(room, [a], () => true)).toBe(true);
        const seated = guestRoom({
            offline: participant('offline', { role: 'host' }),
            peer: participant('peer', { connectionIds: ['peer'] }),
        });
        seated.guestSession!.seats.offline = { digest: 'g' };
        expect(
            promoteConnectedRemoteHostIfNone(
                seated,
                Object.values(seated.participants),
                (id) => id === 'peer',
            ),
        ).toBeUndefined();
        const tieRoom = guestRoom({
            b: participant('b', { connectionIds: ['b'], joinedAt: 2 }),
            a: participant('a', { connectionIds: ['a'], joinedAt: 2 }),
        });
        expect(
            promoteConnectedRemoteHostIfNone(
                tieRoom,
                Object.values(tieRoom.participants),
                (id) => id === 'a' || id === 'b',
            ),
        ).toBe('a');
        expect(
            promoteConnectedRemoteHostIfNone(guestRoom({ tv }), [], () => false),
        ).toBeUndefined();
    });
});
