import { ErrorCode, RoomError, type Room } from '@vkara/room';
import type { StoredRoom } from './guest-resume';

/** Lock only blocks brand-new devices; known participants may reconnect. */
export function canJoinWhenLocked(
    room: Pick<Room, 'locked' | 'participants'>,
    deviceId: string,
): boolean {
    if (!room.locked) return true;
    return Boolean(room.participants[deviceId]);
}

export function pruneDeadConnections(
    room: StoredRoom,
    isClientConnected: (clientId: string) => boolean,
): boolean {
    if (!room.participants || typeof room.participants !== 'object') {
        room.participants = {};
        room.hostDeviceId = room.hostDeviceId ?? '';
        room.locked = Boolean(room.locked);
        return true;
    }

    let changed = false;

    for (const participant of Object.values(room.participants)) {
        const connectionIds = participant.connectionIds.filter(isClientConnected);
        if (connectionIds.length !== participant.connectionIds.length) {
            participant.connectionIds = connectionIds;
            changed = true;
        }
    }

    return changed;
}

export function isHostParticipant(room: Pick<Room, 'participants'>, deviceId: string): boolean {
    const participant = room.participants[deviceId];
    return Boolean(participant && participant.role === 'host');
}

/**
 * Apply a `claimHost` mutation. Only an existing host may run this:
 * TV hosts reclaim the primary `hostDeviceId` slot; members cannot
 * self-promote (GHSA-w67q-x46v-w932).
 */
export function applyClaimHost(room: Room, deviceId: string): void {
    const participant = room.participants[deviceId];
    if (!participant) {
        throw new RoomError(ErrorCode.NOT_IN_ROOM);
    }
    if (participant.role !== 'host') {
        throw new RoomError(ErrorCode.NOT_HOST);
    }
    if (participant.isTvConnection) {
        room.hostDeviceId = participant.deviceId;
    } else if (!room.hostDeviceId || !room.participants[room.hostDeviceId]) {
        room.hostDeviceId = participant.deviceId;
    }
}

export function canUnlockRoom(room: Pick<Room, 'participants'>, deviceId: string): boolean {
    return Boolean(room.participants[deviceId]);
}
