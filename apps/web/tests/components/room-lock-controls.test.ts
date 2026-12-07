import { describe, expect, it } from 'vitest';

import { createTestRoom } from '@vkara/room/test-fixtures';

import {
    canShowRoomLockControls,
    isRoomHost,
} from '@/components/room/room-lock-controls';

function roomWithParticipants(
    entries: Array<{ deviceId: string; role: 'host' | 'member'; primary?: boolean }>,
    locked = false,
) {
    let hostDeviceId = entries[0]?.deviceId ?? '';
    const participants = Object.fromEntries(
        entries.map((entry) => {
            if (entry.primary) hostDeviceId = entry.deviceId;
            return [
                entry.deviceId,
                {
                    deviceId: entry.deviceId,
                    displayName: entry.deviceId,
                    role: entry.role,
                    joinedAt: 1,
                    lastSeen: 1,
                    connectionIds: ['ws-1'],
                    isTvConnection: false,
                    isAgent: false,
                },
            ];
        }),
    );
    return createTestRoom({
        hostDeviceId,
        participants,
        locked,
        clients: ['ws-1'],
    });
}

describe('isRoomHost', () => {
    it('treats primary host and co-host role as host', () => {
        const room = roomWithParticipants(
            [
                { deviceId: 'tv', role: 'host', primary: true },
                { deviceId: 'co', role: 'host' },
                { deviceId: 'mem', role: 'member' },
            ],
            true,
        );
        expect(isRoomHost(room, 'tv')).toBe(true);
        expect(isRoomHost(room, 'co')).toBe(true);
        expect(isRoomHost(room, 'mem')).toBe(false);
    });
});

describe('canShowRoomLockControls', () => {
    const room = roomWithParticipants(
        [
            { deviceId: 'tv', role: 'host', primary: true },
            { deviceId: 'co', role: 'host' },
            { deviceId: 'mem', role: 'member' },
        ],
        false,
    );

    it('shows toggle only for hosts when unlocked', () => {
        expect(canShowRoomLockControls(true, isRoomHost(room, 'tv'))).toBe(true);
        expect(canShowRoomLockControls(true, isRoomHost(room, 'co'))).toBe(true);
        expect(canShowRoomLockControls(true, isRoomHost(room, 'mem'))).toBe(false);
    });

    it('shows toggle only for hosts when locked', () => {
        const locked = { ...room, locked: true };
        expect(canShowRoomLockControls(true, isRoomHost(locked, 'tv'))).toBe(true);
        expect(canShowRoomLockControls(true, isRoomHost(locked, 'co'))).toBe(true);
        expect(canShowRoomLockControls(true, isRoomHost(locked, 'mem'))).toBe(false);
    });

    it('hides toggle when not in room', () => {
        expect(canShowRoomLockControls(false, isRoomHost(room, 'tv'))).toBe(false);
    });
});