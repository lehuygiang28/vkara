import { describe, expect, it } from 'vitest';
import { wsClientMessageSchema } from '@vkara/validators/ws/client-message';
import { createTestRoom } from '../../../../../packages/room/tests/fixtures/room';
import type { Participant } from '@vkara/room';
import {
    handOffRemoteHost,
    issueResumeCredential,
    verifyResumeCredential,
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
