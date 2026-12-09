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
import { STALE_PARTICIPANT_TTL_MS } from '@/modules/room/participant-policy';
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
        expect(verifyResumeCredential(`${'a'.repeat(64)}`, token)).toBe(false);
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

    it('does not assign host when every other remote is offline', () => {
        const host = participant('host', { role: 'host' });
        const offline = participant('offline', { connectionIds: [] });
        handOffRemoteHost([host, offline], host, () => false);
        expect(offline.role).toBe('member');
    });

    it('ignores non-host departures', () => {
        const remote = participant('remote');
        handOffRemoteHost([remote], participant('m', { role: 'member' }), () => true);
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

    it('rejects offline hosts without a guest seat record', () => {
        const host = participant('host', { role: 'host', connectionIds: [] });
        const room = createTestRoom({ participants: { host } }) as StoredRoom;
        expect(remoteHostSeatIsActive(room, host, () => false, 0, STALE_PARTICIPANT_TTL_MS)).toBe(
            false,
        );
        const seated = guestRoom({ host });
        seated.guestSession!.seats.host = { digest: 'd' };
        promoteConnectedRemoteHostIfNone(seated, [host], () => false, 0, STALE_PARTICIPANT_TTL_MS);
        expect(host.role).toBe('host');
    });

    it('uses lastSeen plus ttl when offlineUntil was never recorded', () => {
        const host = participant('host', {
            role: 'host',
            connectionIds: [],
            lastSeen: 1_000,
        });
        const room = guestRoom({ host });
        room.guestSession!.seats.host = { digest: 'd' };
        expect(
            remoteHostSeatIsActive(room, host, () => false, 1_000, STALE_PARTICIPANT_TTL_MS),
        ).toBe(true);
        expect(
            remoteHostSeatIsActive(
                room,
                host,
                () => false,
                1_000 + STALE_PARTICIPANT_TTL_MS,
                STALE_PARTICIPANT_TTL_MS,
            ),
        ).toBe(false);
    });

    it('treats a disconnected remote host as active only inside offline grace', () => {
        const host = participant('host', { role: 'host' });
        const room = guestRoom({ host });
        room.guestSession!.seats.host = { digest: 'd' };
        const now = 1_000_000;
        room.guestSession!.seats.host.offlineUntil = now + STALE_PARTICIPANT_TTL_MS;
        expect(remoteHostSeatIsActive(room, host, () => false, now, STALE_PARTICIPANT_TTL_MS)).toBe(
            true,
        );
        room.guestSession!.seats.host.offlineUntil = now - 1;
        expect(remoteHostSeatIsActive(room, host, () => false, now, STALE_PARTICIPANT_TTL_MS)).toBe(
            false,
        );
    });

    it('promotes the earliest connected phone when no remote host seat remains', () => {
        const a = participant('a', { connectionIds: ['a'] });
        const b = participant('b', { connectionIds: ['b'], joinedAt: 2 });
        const tv = participant('tv', { isTvConnection: true, role: 'host' });
        const room = guestRoom({ a, b, tv });
        promoteConnectedRemoteHostIfNone(room, [a, b, tv], (id) => id === 'a' || id === 'b', 0, 0);
        expect(a.role).toBe('host');
        expect(b.role).toBe('member');
        expect(anyActiveRemoteHostSeat(room, [a], () => true, 0, 0)).toBe(true);
    });

    it('ignores non-remote hosts and no-ops without connected candidates', () => {
        const host = participant('host', { role: 'host', isTvConnection: true });
        const room = guestRoom({ host });
        const disconnected = participant('gone', { role: 'host', connectionIds: [] });
        room.guestSession!.seats.gone = { digest: 'd' };
        const now = 500;
        expect(
            remoteHostSeatIsActive(room, host, () => true, now, STALE_PARTICIPANT_TTL_MS),
        ).toBe(false);
        expect(
            remoteHostSeatIsActive(
                room,
                participant('agent', { isAgent: true, role: 'host' }),
                () => true,
                now,
                STALE_PARTICIPANT_TTL_MS,
            ),
        ).toBe(false);
        expect(
            remoteHostSeatIsActive(room, disconnected, () => false, now, STALE_PARTICIPANT_TTL_MS),
        ).toBe(true);
        expect(remoteHostSeatIsActive(room, disconnected, () => true, now, STALE_PARTICIPANT_TTL_MS)).toBe(
            true,
        );
        delete room.guestSession!.seats.gone;
        expect(
            remoteHostSeatIsActive(room, disconnected, () => false, now, STALE_PARTICIPANT_TTL_MS),
        ).toBe(false);
        promoteConnectedRemoteHostIfNone(
            room,
            [host, disconnected],
            () => false,
            now,
            STALE_PARTICIPANT_TTL_MS,
        );
        expect(disconnected.role).toBe('host');
        const seated = participant('seated', { role: 'host', connectionIds: ['ws'] });
        room.guestSession!.seats.seated = { digest: 's' };
        promoteConnectedRemoteHostIfNone(room, [seated], () => true, now, STALE_PARTICIPANT_TTL_MS);
        expect(seated.role).toBe('host');
        expect(anyActiveRemoteHostSeat(room, [], () => true, now, STALE_PARTICIPANT_TTL_MS)).toBe(
            false,
        );
        const staleSocket = participant('stale', {
            role: 'host',
            connectionIds: ['ghost'],
            lastSeen: 100,
        });
        room.guestSession!.seats.stale = { digest: 'x' };
        expect(
            remoteHostSeatIsActive(room, staleSocket, () => false, 200, STALE_PARTICIPANT_TTL_MS),
        ).toBe(false);
        promoteConnectedRemoteHostIfNone(
            guestRoom({ tv: participant('tv', { isTvConnection: true, connectionIds: ['tv'] }) }),
            [participant('tv', { isTvConnection: true, connectionIds: ['tv'] })],
            (id) => id === 'tv',
            now,
            STALE_PARTICIPANT_TTL_MS,
        );
        const liveHost = participant('live', { role: 'host', connectionIds: ['live'] });
        const peer = participant('peer', { connectionIds: ['peer'] });
        const blocked = guestRoom({ liveHost, peer });
        promoteConnectedRemoteHostIfNone(
            blocked,
            [liveHost, peer],
            (id) => id === 'live' || id === 'peer',
            now,
            STALE_PARTICIPANT_TTL_MS,
        );
        expect(peer.role).toBe('member');
        const tieRoom = guestRoom({
            b: participant('b', { connectionIds: ['b'], joinedAt: 4 }),
            a: participant('a', { connectionIds: ['a'], joinedAt: 4 }),
            tv: participant('tv', { isTvConnection: true, role: 'host' }),
        });
        promoteConnectedRemoteHostIfNone(
            tieRoom,
            Object.values(tieRoom.participants),
            (id) => id === 'a' || id === 'b',
            now,
            STALE_PARTICIPANT_TTL_MS,
        );
        expect(tieRoom.participants.a.role).toBe('host');
        const leaving = participant('host', { role: 'host' });
        const tieA = participant('b', { connectionIds: ['b'], joinedAt: 3 });
        const tieB = participant('a', { connectionIds: ['a'], joinedAt: 3 });
        handOffRemoteHost([leaving, tieA, tieB], leaving, () => true);
        expect(tieB.role).toBe('host');
    });
});
