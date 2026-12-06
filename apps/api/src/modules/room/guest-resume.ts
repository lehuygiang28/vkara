import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Participant, Room } from '@vkara/room';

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
            p !== departing && !p.isTvConnection && !p.isAgent && p.connectionIds.some(isConnected),
    );
    if (remotes.some((p) => p.role === 'host')) return;
    const next = remotes.sort(
        (a, b) => a.joinedAt - b.joinedAt || a.deviceId.localeCompare(b.deviceId),
    )[0];
    if (next) next.role = 'host';
}
