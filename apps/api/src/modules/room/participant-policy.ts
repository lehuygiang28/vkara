import { ErrorCode, RoomError, type Participant, type Room } from '@vkara/room';
import { assignHostOnJoin } from '@/modules/room/assign-host';
import type { StoredRoom } from './guest-resume';

/** Offline participants older than this are removed when the room is unlocked. */
export const STALE_PARTICIPANT_TTL_MS = 5 * 60 * 1000;

/** While locked, keep offline allowlist entries much longer so reconnecting guests are not surprised. */
export const STALE_PARTICIPANT_LOCKED_TTL_MS = 24 * 60 * 60 * 1000;

export function staleParticipantTtlMs(room: Pick<Room, 'locked'>): number {
    return room.locked ? STALE_PARTICIPANT_LOCKED_TTL_MS : STALE_PARTICIPANT_TTL_MS;
}

/** Lock only blocks brand-new devices; known participants may reconnect. */
export function canJoinWhenLocked(
    room: Pick<Room, 'locked' | 'participants'>,
    deviceId: string,
): boolean {
    if (!room.locked) return true;
    return Boolean(room.participants[deviceId]);
}

/** Drop offline participants past the grace window so lock allowlists stay accurate. */
export function pruneStaleParticipants(
    room: StoredRoom,
    now: number,
    isClientConnected: (clientId: string) => boolean,
): boolean {
    if (!room.participants || typeof room.participants !== 'object') {
        room.participants = {};
        room.hostDeviceId = room.hostDeviceId ?? '';
        room.locked = Boolean(room.locked);
        return true;
    }

    const ttlMs = staleParticipantTtlMs(room);
    let changed = false;

    for (const [deviceId, participant] of Object.entries(room.participants)) {
        const session = room.guestSession;
        const seat = session?.seats[deviceId];
        const connectionIds = (participant.connectionIds || []).filter((id) =>
            isClientConnected(id),
        );
        if (connectionIds.length !== participant.connectionIds.length) {
            participant.connectionIds = connectionIds;
            changed = true;
        }
        // The owner credential lives as long as this room, not until guest expiry.
        if (seat && deviceId === room.hostDeviceId) continue;
        if (seat && connectionIds.length === 0 && seat.offlineUntil === undefined) {
            // Match resume's fallback deadline when no disconnect was recorded.
            seat.offlineUntil = participant.lastSeen + ttlMs;
            changed = true;
        }
        if (
            participant.connectionIds.length === 0 &&
            (seat
                ? now >= (seat.offlineUntil ?? Infinity)
                : now - (participant.lastSeen || 0) > ttlMs)
        ) {
            delete room.participants[deviceId];
            if (session) delete session.seats[deviceId];
            changed = true;
            if (!session && room.hostDeviceId === deviceId) {
                promoteHostAfterStalePrune(room);
            }
        }
    }

    return changed;
}

function promoteHostAfterStalePrune(room: Room): void {
    const candidates = Object.values(room.participants)
        .filter((p) => p.connectionIds.length > 0 && !p.isAgent)
        .sort((a, b) => a.joinedAt - b.joinedAt);
    const nextHost = candidates[0];
    if (nextHost) {
        room.hostDeviceId = nextHost.deviceId;
        nextHost.role = 'host';
    } else {
        room.hostDeviceId = '';
    }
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

/**
 * Single join-time host rule for TV-led and remote-created rooms.
 * Skipped for resume and for the creator's initial admission while the room is being created.
 */
export function applyParticipantRoleOnJoin(
    room: StoredRoom,
    participant: Participant,
    opts: {
        isTvClient: boolean;
        isAgent?: boolean;
        isInitialRoomAdmission?: boolean;
        isResume?: boolean;
    },
): void {
    if (room.hostDeviceId === participant.deviceId) {
        participant.role = 'host';
    }

    if (opts.isResume || opts.isInitialRoomAdmission) {
        return;
    }

    assignHostOnJoin(room, participant, {
        isTvClient: opts.isTvClient,
        isAgent: opts.isAgent,
    });

    if (
        room.guestSession?.tvBootstrapAvailable &&
        participant.role === 'host' &&
        !participant.isTvConnection &&
        !participant.isAgent
    ) {
        room.guestSession.tvBootstrapAvailable = false;
    }
}
