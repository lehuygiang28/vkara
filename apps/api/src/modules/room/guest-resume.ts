import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Participant, Room } from '@vkara/room';

function isLiveConnection(connectionIds: string[], isConnected: (id: string) => boolean): boolean {
    return connectionIds.some(isConnected);
}

/** Remote host still entitled to control (connected or within offline grace). */
export function remoteHostSeatIsActive(
    room: StoredRoom,
    participant: Participant,
    isConnected: (id: string) => boolean,
    now: number,
    staleTtlMs: number,
): boolean {
    if (participant.isTvConnection || participant.isAgent || participant.role !== 'host') {
        return false;
    }
    const seat = room.guestSession?.seats[participant.deviceId];
    // Phone-room owner credential outlives offline TTL until explicit leave revokes the seat.
    if (
        seat &&
        participant.deviceId === room.hostDeviceId &&
        participant.role === 'host' &&
        room.participants[participant.deviceId]
    ) {
        return true;
    }
    if (isLiveConnection(participant.connectionIds, isConnected)) return true;
    if (!seat) return false;
    const deadline = seat.offlineUntil ?? participant.lastSeen + staleTtlMs;
    return now < deadline;
}

export function anyActiveRemoteHostSeat(
    room: StoredRoom,
    participants: Participant[],
    isConnected: (id: string) => boolean,
    now: number,
    staleTtlMs: number,
): boolean {
    return participants.some((p) =>
        remoteHostSeatIsActive(room, p, isConnected, now, staleTtlMs),
    );
}

/** When no remote holds the host seat, give host to the earliest connected phone. */
export function promoteConnectedRemoteHostIfNone(
    room: StoredRoom,
    participants: Participant[],
    isConnected: (id: string) => boolean,
    staleTtlMs: number,
): string | undefined {
    const now = Date.now();
    if (anyActiveRemoteHostSeat(room, participants, isConnected, now, staleTtlMs)) return;
    const remotes = participants.filter(
        (p) => !p.isTvConnection && !p.isAgent && isLiveConnection(p.connectionIds, isConnected),
    );
    const next = remotes.sort(
        (a, b) => a.joinedAt - b.joinedAt || a.deviceId.localeCompare(b.deviceId),
    )[0];
    if (!next) return;
    next.role = 'host';
    return next.deviceId;
}

export interface StoredRoom extends Room {
    guestSession?: {
        instanceId: string;
        tvBootstrapAvailable: boolean;
        seats: Record<string, { digest: string; offlineUntil?: number }>;
    };
}

function digestToken(token: string): Buffer {
    return createHash('sha256').update(token, 'ascii').digest();
}

export function issueResumeCredential(): { token: string; digest: string } {
    const token = randomBytes(32).toString('base64url');
    return { token, digest: digestToken(token).toString('hex') };
}

export function verifyResumeCredential(digest: string | undefined, token: string): boolean {
    if (!digest || !/^[a-f0-9]{64}$/.test(digest)) return false;
    // The last character has four data bits and two zero padding bits.
    if (!/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(token)) return false;
    return timingSafeEqual(Buffer.from(digest, 'hex'), digestToken(token));
}

export function handOffRemoteHost(
    participants: Participant[],
    departing: Participant | undefined,
    isConnected: (id: string) => boolean,
): void {
    if (departing?.role !== 'host' || departing.isTvConnection || departing.isAgent) return;
    const remotes = participants.filter(
        (p) =>
            p !== departing && !p.isTvConnection && !p.isAgent && isLiveConnection(p.connectionIds, isConnected),
    );
    if (remotes.some((p) => p.role === 'host')) return;
    const next = remotes.sort(
        (a, b) => a.joinedAt - b.joinedAt || a.deviceId.localeCompare(b.deviceId),
    )[0];
    if (next) next.role = 'host';
}
