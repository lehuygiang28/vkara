import { createTestRoom } from '../../../../../packages/room/tests/fixtures/room';
import { describe, expect, it } from 'vitest';
import type { StoredRoom } from '@/modules/room/guest-resume';

import {
    canJoinWhenLocked,
    canUnlockRoom,
    isHostParticipant,
    pruneDeadConnections,
} from '@/modules/room/participant-policy';

function participant(
    deviceId: string,
    overrides: Partial<{
        role: 'host' | 'member';
        joinedAt: number;
        lastSeen: number;
        connectionIds: string[];
        isTvConnection: boolean;
        isAgent: boolean;
    }> = {},
) {
    return {
        deviceId,
        displayName: deviceId,
        role: overrides.role ?? 'member',
        joinedAt: overrides.joinedAt ?? 1,
        lastSeen: overrides.lastSeen ?? 1,
        connectionIds: overrides.connectionIds ?? [],
        isTvConnection: overrides.isTvConnection ?? false,
        isAgent: overrides.isAgent ?? false,
    };
}

describe('canJoinWhenLocked', () => {
    it('allows join when room is unlocked', () => {
        const room = createTestRoom({ locked: false, participants: {} });
        expect(canJoinWhenLocked(room, 'new-device')).toBe(true);
    });

    it('blocks new devices when locked', () => {
        const room = createTestRoom({
            locked: true,
            participants: { host: participant('host', { role: 'host' }) },
        });
        expect(canJoinWhenLocked(room, 'stranger')).toBe(false);
    });

    it('allows known participants to rejoin when locked', () => {
        const room = createTestRoom({
            locked: true,
            participants: { guest: participant('guest') },
        });
        expect(canJoinWhenLocked(room, 'guest')).toBe(true);
    });
});

describe('pruneDeadConnections', () => {
    it('keeps guest seats when stale sockets are discovered after restart', () => {
        const room: StoredRoom = {
            ...createTestRoom({
                hostDeviceId: 'host',
                participants: {
                    host: participant('host', { role: 'host', connectionIds: ['old-host'] }),
                    guest: participant('guest', { connectionIds: ['old-guest'] }),
                },
            }),
            guestSession: {
                instanceId: 'room-instance',
                tvBootstrapAvailable: false,
                seats: { host: { digest: 'owner' }, guest: { digest: 'guest' } },
            },
        };
        expect(pruneDeadConnections(room, () => false)).toBe(true);
        expect(room.participants.guest?.connectionIds).toEqual([]);
        expect(room.guestSession?.seats).toEqual({
            host: { digest: 'owner' },
            guest: { digest: 'guest' },
        });
        expect(room.participants.host?.connectionIds).toEqual([]);
        expect(room.hostDeviceId).toBe('host');
    });

    it('keeps offline participants in an unlocked room', () => {
        const room = createTestRoom({
            locked: false,
            hostDeviceId: 'host',
            participants: {
                host: participant('host', { role: 'host' }),
                guest: participant('guest', { lastSeen: 0 }),
            },
        });

        const changed = pruneDeadConnections(room, () => false);

        expect(changed).toBe(false);
        expect(room.participants.guest).toBeDefined();
        expect(room.participants.host).toBeDefined();
    });

    it('keeps offline allowlist entries while locked', () => {
        const room = createTestRoom({
            locked: true,
            hostDeviceId: 'host',
            participants: {
                host: participant('host', { role: 'host', lastSeen: 0 }),
                guest: participant('guest', { lastSeen: 0 }),
            },
        });
        const changed = pruneDeadConnections(room, () => false);

        expect(changed).toBe(false);
        expect(room.participants.guest).toBeDefined();
    });

    it('does not promote a live member when the primary host loses its socket', () => {
        const room = createTestRoom({
            locked: false,
            hostDeviceId: 'host',
            participants: {
                host: participant('host', { role: 'host', connectionIds: ['gone'] }),
                guest: participant('guest', {
                    role: 'member',
                    lastSeen: 100,
                    joinedAt: 2,
                    connectionIds: ['ws-guest'],
                }),
            },
        });
        expect(pruneDeadConnections(room, (id) => id === 'ws-guest')).toBe(true);
        expect(room.participants.host).toMatchObject({ role: 'host', connectionIds: [] });
        expect(room.hostDeviceId).toBe('host');
        expect(room.participants.guest).toMatchObject({
            role: 'member',
            connectionIds: ['ws-guest'],
        });
    });

    it('does not promote an agent when the primary host loses its socket', () => {
        const room = createTestRoom({
            locked: false,
            hostDeviceId: 'host',
            participants: {
                host: participant('host', { role: 'host', connectionIds: ['gone'] }),
                agent: participant('agent', {
                    role: 'member',
                    lastSeen: 100,
                    joinedAt: 2,
                    connectionIds: ['ws-agent'],
                    isAgent: true,
                }),
            },
        });
        expect(pruneDeadConnections(room, (id) => id === 'ws-agent')).toBe(true);
        expect(room.participants.host).toMatchObject({ role: 'host', connectionIds: [] });
        expect(room.hostDeviceId).toBe('host');
        expect(room.participants.agent?.role).toBe('member');
    });
});

describe('host and unlock helpers', () => {
    it('identifies host participants', () => {
        const room = createTestRoom({
            participants: { host: participant('host', { role: 'host' }) },
        });
        expect(isHostParticipant(room, 'host')).toBe(true);
        expect(isHostParticipant(room, 'guest')).toBe(false);
    });

    it('allows any in-room member to unlock', () => {
        const room = createTestRoom({
            participants: {
                host: participant('host', { role: 'host' }),
                guest: participant('guest'),
            },
        });
        expect(canUnlockRoom(room, 'host')).toBe(true);
        expect(canUnlockRoom(room, 'guest')).toBe(true);
        expect(canUnlockRoom(room, 'stranger')).toBe(false);
    });
});
