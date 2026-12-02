import { describe, expect, it } from 'vitest';
import type { ClientMessage } from '@vkara/validators/ws/client-message';
import type { YouTubeVideo } from '@vkara/youtube';

import { ErrorCode } from '../src/errors';
import {
    createParticipant,
    createRoomDocument,
    noteSocketClosed,
    pruneStaleMembers,
    reduceRoom,
    STALE_PARTICIPANT_TTL_MS,
    toPublicRoom,
} from '../src/reduce';
import type { Room } from '../src/websocket';

const now = 1_700_000_000_000;

function video(id: string): YouTubeVideo {
    return {
        id,
        duration: 30,
        duration_formatted: '0:30',
        title: id,
        type: 'video',
        uploadedAt: '',
        url: `https://www.youtube.com/watch?v=${id}`,
        views: 0,
        channels: [],
        thumbnails: [],
    };
}

function command(message: Omit<ClientMessage, 'id' | 'timestamp'>): ClientMessage {
    return { id: 'm1', timestamp: now, ...message };
}

function roomWith(guest = true): Room {
    const host = createParticipant({
        deviceId: 'host',
        displayName: 'Host',
        role: 'host',
        now,
        secretHash: 'host-hash',
        isTvConnection: true,
    });
    const room = createRoomDocument({ id: '1234', now, host });
    if (!guest) return room;
    room.participants.guest = createParticipant({
        deviceId: 'guest',
        displayName: 'Guest',
        role: 'member',
        now,
        secretHash: 'guest-hash',
    });
    return room;
}

const online = new Set(['host', 'guest']);

describe('reduceRoom', () => {
    it('rejects a duplicate add and leaves the queue untouched', () => {
        const room = roomWith();
        room.videoQueue = [video('aaaaaaaaaaa')];
        const result = reduceRoom(room, command({ type: 'addVideo', video: video('aaaaaaaaaaa') }), {
            actorId: 'guest',
            now,
            online,
        });
        expect(result).toEqual({ ok: false, code: ErrorCode.ALREADY_IN_QUEUE });
        expect(room.videoQueue).toHaveLength(1);
    });

    it('rejects a video the server marked not embeddable', () => {
        const room = roomWith();
        const result = reduceRoom(room, command({ type: 'addVideo', video: video('bbbbbbbbbbb') }), {
            actorId: 'guest',
            now,
            online,
            skipVideoIds: ['bbbbbbbbbbb'],
        });
        expect(result).toEqual({ ok: false, code: ErrorCode.VIDEO_NOT_EMBEDDABLE });
        expect(room.playingNow).toBeNull();
    });

    it('ignores videoFinished for a video that is no longer playing', () => {
        const room = roomWith();
        room.playingNow = video('currentvide');
        room.videoQueue = [video('nextvideoid')];
        const result = reduceRoom(
            room,
            command({ type: 'videoFinished', videoId: 'oldvideoidx' }),
            { actorId: 'host', now, online },
        );
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.changed).toBe(false);
            expect(result.room.playingNow?.id).toBe('currentvide');
        }
    });

    it('advances when videoFinished names the current video', () => {
        const room = roomWith();
        room.playingNow = video('currentvide');
        room.videoQueue = [video('nextvideoid')];
        const result = reduceRoom(
            room,
            command({ type: 'videoFinished', videoId: 'currentvide' }),
            { actorId: 'host', now, online },
        );
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.room.playingNow?.id).toBe('nextvideoid');
            expect(result.room.videoQueue).toHaveLength(0);
            expect(result.room.historyQueue[0]?.id).toBe('currentvide');
        }
    });

    it('keeps the host role when the socket closes', () => {
        const room = roomWith(false);
        const result = noteSocketClosed(room, 'host', now + 1000);
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.room.participants.host?.role).toBe('host');
            expect(result.room.hostDeviceId).toBe('host');
        }
    });

    it('promotes a remaining member only when the host leaves', () => {
        const room = roomWith();
        const result = reduceRoom(room, command({ type: 'leaveRoom' }), {
            actorId: 'host',
            now,
            online,
        });
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.room.participants.host).toBeUndefined();
            expect(result.room.participants.guest?.role).toBe('host');
            expect(result.room.hostDeviceId).toBe('guest');
        }
    });

    it('lets any member unlock and only a host lock', () => {
        const room = roomWith();
        const locked = reduceRoom(room, command({ type: 'lockRoom' }), {
            actorId: 'guest',
            now,
            online,
        });
        expect(locked).toEqual({ ok: false, code: ErrorCode.NOT_HOST });
        const byHost = reduceRoom(room, command({ type: 'lockRoom' }), {
            actorId: 'host',
            now,
            online,
        });
        expect(byHost.ok).toBe(true);
        if (!byHost.ok) return;
        const unlocked = reduceRoom(byHost.room, command({ type: 'unlockRoom' }), {
            actorId: 'guest',
            now,
            online,
        });
        expect(unlocked.ok).toBe(true);
        if (unlocked.ok) expect(unlocked.room.locked).toBe(false);
    });

    it('does not promote an agent', () => {
        const room = roomWith();
        room.participants.agent = createParticipant({
            deviceId: 'agent',
            displayName: 'Agent',
            role: 'member',
            now,
            secretHash: 'agent-hash',
            isAgent: true,
        });
        const result = reduceRoom(
            room,
            command({ type: 'promoteParticipant', targetDeviceId: 'agent' }),
            { actorId: 'host', now, online },
        );
        expect(result).toEqual({ ok: false, code: ErrorCode.INVALID_MESSAGE });
        expect(room.participants.agent?.role).toBe('member');
    });

    it('omits secrets and password hashes from the public snapshot', () => {
        const room = roomWith(false);
        room.passwordHash = 'pw-hash';
        const pub = toPublicRoom(room, new Set(['host']));
        expect(JSON.stringify(pub)).not.toContain('host-hash');
        expect(JSON.stringify(pub)).not.toContain('pw-hash');
        expect(pub.hasPassword).toBe(true);
        expect(pub.participants.host?.connectionIds).toEqual(['online']);
        expect(pub.participants.host?.secretHash).toBeUndefined();
    });

    it('prunes an offline guest and keeps a connected host', () => {
        const room = roomWith();
        room.participants.guest!.lastSeen = now - STALE_PARTICIPANT_TTL_MS - 1;
        const result = pruneStaleMembers(room, { now, online: new Set(['host']) });
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.room.participants.guest).toBeUndefined();
            expect(result.room.participants.host?.role).toBe('host');
        }
    });
});
