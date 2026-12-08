import { describe, expect, it } from 'vitest';

import { applyParticipantRoleOnJoin } from '@/modules/room/participant-policy';
import { createTestRoom } from '../../../../../packages/room/tests/fixtures/room';
import type { Participant } from '@vkara/room';

function participant(
    deviceId: string,
    overrides: Partial<Participant> = {},
): Participant {
    return {
        deviceId,
        displayName: deviceId,
        role: 'member',
        joinedAt: 1,
        lastSeen: 1,
        connectionIds: ['ws-1'],
        isTvConnection: false,
        isAgent: false,
        ...overrides,
    };
}

describe('applyParticipantRoleOnJoin', () => {
    it('promotes the first human remote in a TV-led room after normal join admission', () => {
        const tv = participant('tv', { role: 'host', isTvConnection: true });
        const phone = participant('phone');
        const room = createTestRoom({
            hostDeviceId: 'tv',
            participants: { tv, phone },
            guestSession: { instanceId: 'sess', tvBootstrapAvailable: true, seats: {} },
        });

        applyParticipantRoleOnJoin(room, phone, { isTvClient: false });

        expect(phone.role).toBe('host');
        expect(room.guestSession?.tvBootstrapAvailable).toBe(false);
    });

    it('does not promote a second remote when a co-host already exists', () => {
        const tv = participant('tv', { role: 'host', isTvConnection: true });
        const first = participant('first', { role: 'host' });
        const second = participant('second');
        const room = createTestRoom({
            hostDeviceId: 'tv',
            participants: { tv, first, second },
            guestSession: { instanceId: 'sess', tvBootstrapAvailable: false, seats: {} },
        });

        applyParticipantRoleOnJoin(room, second, { isTvClient: false });

        expect(second.role).toBe('member');
    });

    it('skips co-host promotion on the TV creator initial admission', () => {
        const tv = participant('tv', { isTvConnection: true });
        const room = createTestRoom({
            hostDeviceId: 'tv',
            participants: { tv },
            guestSession: { instanceId: 'sess', tvBootstrapAvailable: true, seats: {} },
        });

        applyParticipantRoleOnJoin(room, tv, {
            isTvClient: true,
            isInitialRoomAdmission: true,
        });

        expect(tv.role).toBe('host');
        expect(room.guestSession?.tvBootstrapAvailable).toBe(true);
    });
});