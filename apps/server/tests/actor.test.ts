import { describe, expect, it } from 'vitest';
import { ErrorCode } from '@vkara/room';

import { createRoomActor, ROOM_TTL_REFRESH_MS } from '../src/actor';
import { hashSecret } from '../src/identity';
import { memoryRoomStore, type RoomStore } from '../src/store';

const now = 1_700_000_000_000;

function video(id: string) {
    return {
        id,
        duration: 30,
        duration_formatted: '0:30',
        title: id,
        type: 'video',
        uploadedAt: '',
        url: `https://www.youtube.com/watch?v=${id}`,
        views: 1,
        channels: [{ name: 'Channel', verified: false }],
        thumbnails: [{ url: 'https://i.ytimg.com/vi/x/default.jpg' }],
    };
}

function actor(options?: { embeddable?: (id: string) => Promise<boolean>; store?: RoomStore }) {
    let n = 0;
    return createRoomActor({
        store: options?.store ?? memoryRoomStore(),
        now: () => now,
        embeddable: options?.embeddable,
        mint: () => {
            n += 1;
            const secret = `secret-value-${n}`.padEnd(20, 'x');
            return { deviceId: `device-${n}`, secret, secretHash: hashSecret(secret) };
        },
        roomCode: () => '1234',
    });
}

describe('room actor', () => {
    it('keeps the host role after the socket drops and the same secret returns', async () => {
        const rooms = actor();
        rooms.attach('tv', '1.1.1.1');
        const created = await rooms.handle('tv', {
            id: 'c1',
            timestamp: now,
            type: 'createRoom',
            isTvClient: true,
            displayName: 'TV',
        });
        const credential = created.find((item) => item.message.type === 'deviceCredential');
        expect(credential?.message.type).toBe('deviceCredential');
        if (credential?.message.type !== 'deviceCredential') return;
        const joined = created.find((item) => item.message.type === 'roomJoined');
        expect(JSON.stringify(joined)).not.toContain(credential.message.secret);
        expect(JSON.stringify(joined)).not.toContain('secretHash');

        await rooms.detach('tv');
        const stored = await rooms.readRoom('1234');
        expect(stored?.participants[credential.message.deviceId]?.role).toBe('host');

        rooms.attach('tv2', '1.1.1.1');
        const rejoined = await rooms.handle('tv2', {
            id: 'j1',
            timestamp: now,
            type: 'reJoinRoom',
            roomId: '1234',
            deviceId: credential.message.deviceId,
            deviceSecret: credential.message.secret,
        });
        const again = rejoined.find((item) => item.message.type === 'roomJoined');
        expect(again?.message.type).toBe('roomJoined');
        if (again?.message.type === 'roomJoined') {
            expect(again.message.room.participants[credential.message.deviceId]?.role).toBe('host');
        }
    });

    it('does not let a wrong secret take the host', async () => {
        const rooms = actor();
        rooms.attach('tv', '1.1.1.1');
        const created = await rooms.handle('tv', {
            id: 'c1',
            timestamp: now,
            type: 'createRoom',
            displayName: 'TV',
        });
        const credential = created.find((item) => item.message.type === 'deviceCredential');
        if (credential?.message.type !== 'deviceCredential') throw new Error('missing credential');

        rooms.attach('phone', '2.2.2.2');
        await rooms.handle('phone', {
            id: 'j1',
            timestamp: now,
            type: 'joinRoom',
            roomId: '1234',
            deviceId: credential.message.deviceId,
            deviceSecret: 'not-the-real-secret',
        });
        const stored = await rooms.readRoom('1234');
        expect(stored?.participants[credential.message.deviceId]?.role).toBe('host');
        expect(stored?.hostDeviceId).toBe(credential.message.deviceId);
        expect(Object.keys(stored?.participants ?? {})).toHaveLength(2);
    });

    it('uses one error for a missing room and a bad password', async () => {
        const rooms = actor();
        rooms.attach('tv', '1.1.1.1');
        await rooms.handle('tv', {
            id: 'c1',
            timestamp: now,
            type: 'createRoom',
            password: 'secret-password',
        });
        rooms.attach('a', '3.3.3.3');
        const missing = await rooms.handle('a', {
            id: 'm1',
            timestamp: now,
            type: 'joinRoom',
            roomId: '9999',
            password: 'secret-password',
        });
        rooms.attach('b', '3.3.3.3');
        const wrong = await rooms.handle('b', {
            id: 'm2',
            timestamp: now,
            type: 'joinRoom',
            roomId: '1234',
            password: 'nope-password',
        });
        expect(missing[0]?.message).toEqual({
            type: 'errorWithCode',
            code: ErrorCode.INCORRECT_PASSWORD,
        });
        expect(wrong[0]?.message).toEqual(missing[0]?.message);
    });

    it('refuses the 11th failed join from one address', async () => {
        const rooms = actor();
        rooms.attach('tv', '1.1.1.1');
        await rooms.handle('tv', {
            id: 'c1',
            timestamp: now,
            type: 'createRoom',
            password: 'secret-password',
        });
        rooms.attach('probe', '9.9.9.9');
        for (let i = 0; i < 10; i += 1) {
            await rooms.handle('probe', {
                id: `bad-${i}`,
                timestamp: now,
                type: 'joinRoom',
                roomId: '0000',
            });
        }
        const blocked = await rooms.handle('probe', {
            id: 'good',
            timestamp: now,
            type: 'joinRoom',
            roomId: '1234',
            password: 'secret-password',
        });
        expect(blocked[0]?.message).toEqual({
            type: 'errorWithCode',
            code: ErrorCode.INCORRECT_PASSWORD,
        });
        const stored = await rooms.readRoom('1234');
        expect(Object.keys(stored?.participants ?? {})).toHaveLength(1);
    });

    it('does not change the queue when the video is already there or not embeddable', async () => {
        const writes: string[] = [];
        const store = memoryRoomStore();
        const wrapped: RoomStore = {
            ...store,
            async set(key, value) {
                writes.push(key);
                await store.set(key, value);
            },
        };
        const rooms = actor({
            store: wrapped,
            embeddable: async (id) => id !== 'blockedvide',
        });
        rooms.attach('tv', '1.1.1.1');
        await rooms.handle('tv', { id: 'c1', timestamp: now, type: 'createRoom' });
        const added = await rooms.handle('tv', {
            id: 'a1',
            timestamp: now,
            type: 'addVideo',
            video: video('okvideoid01'),
        });
        expect(added.some((item) => item.message.type === 'errorWithCode')).toBe(false);
        const duplicate = await rooms.handle('tv', {
            id: 'a2',
            timestamp: now,
            type: 'addVideo',
            video: video('okvideoid01'),
        });
        expect(duplicate[0]?.message).toEqual({
            type: 'errorWithCode',
            code: ErrorCode.ALREADY_IN_QUEUE,
        });
        const blocked = await rooms.handle('tv', {
            id: 'a3',
            timestamp: now,
            type: 'addVideo',
            video: video('blockedvide'),
        });
        expect(blocked[0]?.message).toEqual({
            type: 'errorWithCode',
            code: ErrorCode.VIDEO_NOT_EMBEDDABLE,
        });
        const stored = await rooms.readRoom('1234');
        expect(stored?.playingNow?.id).toBe('okvideoid01');
        expect(stored?.videoQueue).toHaveLength(0);
        const writesBeforeFailure = writes.length;
        wrapped.set = async () => {
            throw new Error('redis down');
        };
        const failed = await rooms.handle('tv', {
            id: 'a4',
            timestamp: now,
            type: 'addVideo',
            video: video('othervideo1'),
        });
        expect(failed[0]?.message).toEqual({
            type: 'errorWithCode',
            code: ErrorCode.INTERNAL_ERROR,
        });
        const after = await rooms.readRoom('1234');
        expect(after?.playingNow?.id).toBe('okvideoid01');
        expect(after?.videoQueue.map((item) => item.id)).toEqual([]);
        expect(writes.length).toBe(writesBeforeFailure);
    });

    it('ignores videoFinished for a video that is no longer current', async () => {
        const rooms = actor();
        rooms.attach('tv', '1.1.1.1');
        await rooms.handle('tv', { id: 'c1', timestamp: now, type: 'createRoom' });
        await rooms.handle('tv', {
            id: 'a1',
            timestamp: now,
            type: 'addVideo',
            video: video('firstvideo1'),
        });
        await rooms.handle('tv', {
            id: 'a2',
            timestamp: now,
            type: 'addVideo',
            video: video('secondvide2'),
        });
        const stale = await rooms.handle('tv', {
            id: 'f1',
            timestamp: now,
            type: 'videoFinished',
            videoId: 'not-current',
        });
        expect(stale.some((item) => item.message.type === 'roomUpdate')).toBe(false);
        const advanced = await rooms.handle('tv', {
            id: 'f2',
            timestamp: now,
            type: 'videoFinished',
            videoId: 'firstvideo1',
        });
        expect(advanced.some((item) => item.message.type === 'roomUpdate')).toBe(true);
        const stored = await rooms.readRoom('1234');
        expect(stored?.playingNow?.id).toBe('secondvide2');
    });

    it('keeps a playback clock tick in memory and off the full room broadcast', async () => {
        const sets: string[] = [];
        const store = memoryRoomStore();
        const wrapped: RoomStore = {
            ...store,
            async set(key, value, ttlSeconds) {
                sets.push(value);
                await store.set(key, value, ttlSeconds);
            },
        };
        const rooms = actor({ store: wrapped });
        rooms.attach('tv', '1.1.1.1');
        await rooms.handle('tv', { id: 'c1', timestamp: now, type: 'createRoom' });
        await rooms.handle('tv', {
            id: 'a1',
            timestamp: now,
            type: 'addVideo',
            video: video('okvideoid01'),
        });
        const writesAfterQueue = sets.length;
        const synced = await rooms.handle('tv', {
            id: 't1',
            timestamp: now,
            type: 'syncPlaybackPosition',
            time: 40,
            videoId: 'okvideoid01',
        });
        expect(sets).toHaveLength(writesAfterQueue);
        expect(synced.some((item) => item.message.type === 'roomUpdate')).toBe(false);
        expect(synced.some((item) => item.message.type === 'currentTimeChanged')).toBe(true);
        const stored = await rooms.readRoom('1234');
        expect(stored?.currentTime).toBe(40);
    });

    it('answers a ping while another room is waiting on an embed check', async () => {
        let release: () => void = () => {};
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const rooms = actor({
            embeddable: async () => {
                await gate;
                return true;
            },
        });
        rooms.attach('tv', '1.1.1.1');
        await rooms.handle('tv', { id: 'c1', timestamp: now, type: 'createRoom' });
        const adding = rooms.handle('tv', {
            id: 'a1',
            timestamp: now,
            type: 'addVideo',
            video: video('okvideoid01'),
        });
        rooms.attach('phone', '2.2.2.2');
        const ping = await Promise.race([
            rooms.handle('phone', { id: 'p1', timestamp: now, type: 'ping' }),
            new Promise<never>((_, reject) => {
                setTimeout(() => reject(new Error('ping blocked')), 200);
            }),
        ]);
        expect(ping[0]?.message).toEqual({ type: 'pong' });
        release();
        await adding;
    });

    it('snapshots the playback position to the store every ten minutes', async () => {
        let clock = now;
        const sets: string[] = [];
        const store = memoryRoomStore();
        const wrapped: RoomStore = {
            ...store,
            async set(key, value, ttlSeconds) {
                sets.push(value);
                await store.set(key, value, ttlSeconds);
            },
        };
        const rooms = createRoomActor({
            store: wrapped,
            now: () => clock,
            mint: () => {
                const secret = 'secret-value-clock'.padEnd(20, 'x');
                return { deviceId: 'device-clock', secret, secretHash: hashSecret(secret) };
            },
            roomCode: () => '1234',
        });
        rooms.attach('tv', '1.1.1.1');
        await rooms.handle('tv', { id: 'c1', timestamp: clock, type: 'createRoom' });
        await rooms.handle('tv', {
            id: 'a1',
            timestamp: clock,
            type: 'addVideo',
            video: video('okvideoid01'),
        });
        const writesAfterQueue = sets.length;
        await rooms.handle('tv', {
            id: 't1',
            timestamp: clock,
            type: 'syncPlaybackPosition',
            time: 40,
            videoId: 'okvideoid01',
        });
        expect(sets).toHaveLength(writesAfterQueue);

        clock += ROOM_TTL_REFRESH_MS;
        await rooms.handle('tv', {
            id: 't2',
            timestamp: clock,
            type: 'syncPlaybackPosition',
            time: 80,
            videoId: 'okvideoid01',
        });
        expect(sets).toHaveLength(writesAfterQueue + 1);
        expect(sets.at(-1)).toContain('"currentTime":80');
    });
});
