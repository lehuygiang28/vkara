import { describe, expect, it } from 'vitest';
import type { ClientMessage } from '@vkara/validators/ws/client-message';
import type { YouTubeVideo } from '@vkara/youtube';

import { ErrorCode } from '../src/errors';
import { createParticipant, createRoomDocument, reduceRoom } from '../src/reduce';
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

function roomWithGuest(): Room {
    const host = createParticipant({
        deviceId: 'host',
        displayName: 'Host',
        role: 'host',
        now,
        secretHash: 'host-hash',
        isTvConnection: true,
    });
    const room = createRoomDocument({ id: '1234', now, host });
    room.participants.guest = createParticipant({
        deviceId: 'guest',
        displayName: 'Guest',
        role: 'member',
        now,
        secretHash: 'guest-hash',
    });
    room.participants.cohost = createParticipant({
        deviceId: 'cohost',
        displayName: 'Cohost',
        role: 'host',
        now,
        secretHash: 'cohost-hash',
    });
    room.playingNow = video('aaaaaaaaaaa');
    room.isPlaying = true;
    room.currentTime = 12;
    room.videoQueue = [video('bbbbbbbbbbb')];
    return room;
}

const online = new Set(['host', 'guest', 'cohost']);

describe('playback authority', () => {
    it('lets a member queue a song and blocks every command that changes playback', () => {
        const room = roomWithGuest();
        const queued = reduceRoom(
            room,
            command({ type: 'addVideo', video: video('ccccccccccc') }),
            {
                actorId: 'guest',
                now,
                online,
            },
        );
        expect(queued.ok).toBe(true);

        const disruptive = [
            command({ type: 'pause' }),
            command({ type: 'play' }),
            command({ type: 'seek', time: 3 }),
            command({ type: 'replay' }),
            command({ type: 'nextVideo' }),
            command({ type: 'playNow', video: video('ddddddddddd') }),
            command({ type: 'setVolume', volume: 0 }),
            command({ type: 'removeVideoFromQueue', videoId: 'bbbbbbbbbbb' }),
            command({ type: 'moveToTop', videoId: 'bbbbbbbbbbb' }),
            command({ type: 'shuffleQueue' }),
            command({ type: 'clearQueue' }),
            command({ type: 'addVideoAndMoveToTop', video: video('eeeeeeeeeee') }),
            command({ type: 'videoFinished', videoId: 'aaaaaaaaaaa' }),
            command({ type: 'skipUnplayableVideo', videoId: 'aaaaaaaaaaa' }),
            command({
                type: 'syncPlaybackPosition',
                time: 1,
                videoId: 'aaaaaaaaaaa',
                force: true,
            }),
            command({ type: 'tiktokNavigatePhoto', videoId: 'aaaaaaaaaaa', index: 1 }),
            command({ type: 'setAutoPlayNext', enabled: true }),
        ] as const;

        for (const message of disruptive) {
            const result = reduceRoom(room, message, { actorId: 'guest', now, online });
            expect(result, message.type).toEqual({ ok: false, code: ErrorCode.NOT_HOST });
        }

        expect(room.isPlaying).toBe(true);
        expect(room.currentTime).toBe(12);
        expect(room.playingNow?.id).toBe('aaaaaaaaaaa');
        expect(room.videoQueue.map((item) => item.id)).toEqual(['bbbbbbbbbbb']);
    });

    it('lets a host and a promoted co-host pause', () => {
        const room = roomWithGuest();
        const hostPause = reduceRoom(room, command({ type: 'pause' }), {
            actorId: 'host',
            now,
            online,
        });
        const cohostPause = reduceRoom(room, command({ type: 'pause' }), {
            actorId: 'cohost',
            now,
            online,
        });
        expect(hostPause.ok).toBe(true);
        expect(cohostPause.ok).toBe(true);
        if (hostPause.ok) expect(hostPause.room.isPlaying).toBe(false);
        if (cohostPause.ok) expect(cohostPause.room.isPlaying).toBe(false);
    });
});
