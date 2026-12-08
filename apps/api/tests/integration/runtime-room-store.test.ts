import { beforeEach, expect, it, vi } from 'vitest';
import { ErrorCode, RoomError } from '@vkara/room';
import { createTestRoom } from '../../../../packages/room/tests/fixtures/room';

import {
    loadRoom,
    mutateRoom,
    requireRoom,
    roomMutationAuthority,
    writeRoom,
} from '@/utils/room-store';
import { offlineRedis, song } from './runtime-fixtures';

vi.mock('@/redis', async () => ({ redis: (await import('./runtime-fixtures')).offlineRedis }));

const roomId = '4821';

beforeEach(() => offlineRedis.reset());

it('preserves both concurrent edits without losing one to a stale room snapshot', async () => {
    await writeRoom(roomId, createTestRoom({ id: roomId }));
    const a = song('karaoke0001');
    const b = song('karaoke0002');
    await Promise.all(
        [a, b].map((video) =>
            mutateRoom(roomId, (room) => {
                room.videoQueue.push(video);
            }),
        ),
    );
    expect((await requireRoom(roomId)).videoQueue.map(({ id }) => id).sort()).toEqual([a.id, b.id]);
});

it('commits an invite, room and connection binding together only when admission succeeds', async () => {
    const inviteKey = 'room-invite';
    const invite = JSON.stringify({ roomId });
    const socketId = 'guest-socket';
    const participantId = 'guest';
    const options = { inviteKey, bind: { socketId, participantId } };
    await writeRoom(roomId, createTestRoom({ id: roomId, locked: true }));
    await offlineRedis.set(inviteKey, invite);
    const admit = (room: ReturnType<typeof createTestRoom>, candidate?: string | null) => {
        if (room.locked) throw new RoomError(ErrorCode.ROOM_LOCKED);
        if (candidate !== invite) throw new RoomError(ErrorCode.INCORRECT_PASSWORD);
        room.clients.push(socketId);
    };
    await expect(mutateRoom(roomId, admit, options)).rejects.toMatchObject({
        code: ErrorCode.ROOM_LOCKED,
    });
    expect(await offlineRedis.get(inviteKey)).toBe(invite);
    expect(await offlineRedis.hgetall(`client:${socketId}`)).toEqual({});
    expect((await requireRoom(roomId)).clients).toEqual([]);

    await mutateRoom(roomId, (room) => {
        room.locked = false;
    });
    await mutateRoom(roomId, admit, options);
    expect(await offlineRedis.get(inviteKey)).toBeNull();
    expect(await offlineRedis.hgetall(`client:${socketId}`)).toEqual({
        roomId,
        deviceId: participantId,
    });
    expect((await requireRoom(roomId)).clients).toEqual([socketId]);
});

it('rejects a pending mutation after its connection has left, without reviving the binding', async () => {
    const socketId = 'leaving-socket';
    await mutateRoom(roomId, () => {}, {
        initialRoom: createTestRoom({ id: roomId, clients: [socketId] }),
        bind: { socketId, participantId: 'guest' },
    });
    const leave = mutateRoom(
        roomId,
        (room) => {
            room.clients = [];
        },
        { unbind: () => [socketId] },
    );
    const latePause = roomMutationAuthority.run({ roomId, socketId, participantId: 'guest' }, () =>
        mutateRoom(roomId, (room) => {
            room.volume = 8;
        }),
    );
    await Promise.all([
        leave,
        expect(latePause).rejects.toMatchObject({ code: ErrorCode.NOT_IN_ROOM }),
    ]);
    expect(await requireRoom(roomId)).toMatchObject({ clients: [], volume: 100 });
    expect(await offlineRedis.hgetall(`client:${socketId}`)).toEqual({});
});

it('distinguishes a missing room, a missing rejoin target and unreadable stored data', async () => {
    await expect(requireRoom(roomId)).rejects.toMatchObject({ code: ErrorCode.ROOM_NOT_FOUND });
    await expect(requireRoom(roomId, true)).rejects.toMatchObject({
        code: ErrorCode.REJOIN_ROOM_NOT_FOUND,
    });
    await expect(requireRoom('invalid')).rejects.toMatchObject({ code: ErrorCode.INVALID_MESSAGE });
    await offlineRedis.set(`room:${roomId}`, '{incomplete');
    await expect(loadRoom(roomId)).rejects.toMatchObject({ code: ErrorCode.INTERNAL_ERROR });
    await expect(mutateRoom(roomId, () => {})).rejects.toMatchObject({
        code: ErrorCode.INTERNAL_ERROR,
    });
    expect(await offlineRedis.get(`room:${roomId}`)).toBe('{incomplete');
});

it.each([
    [false, ErrorCode.ROOM_NOT_FOUND],
    [true, ErrorCode.REJOIN_ROOM_NOT_FOUND],
])('does not call the mutator for a missing room (isRejoin=%s)', async (isRejoin, code) => {
    const update = vi.fn();
    await expect(mutateRoom(roomId, update, { isRejoin })).rejects.toMatchObject({ code });
    expect(update).not.toHaveBeenCalled();
    expect(await loadRoom(roomId)).toBeNull();
});

it('leaves the existing room intact when a new room claims the same code', async () => {
    await writeRoom(roomId, createTestRoom({ id: roomId, volume: 42 }));
    const update = vi.fn();
    await expect(
        mutateRoom(roomId, update, {
            initialRoom: createTestRoom({ id: roomId, volume: 80 }),
        }),
    ).rejects.toMatchObject({ code: ErrorCode.INTERNAL_ERROR });
    expect(update).not.toHaveBeenCalled();
    expect(await requireRoom(roomId)).toMatchObject({ volume: 42 });
    await expect(mutateRoom('invalid', update)).rejects.toMatchObject({
        code: ErrorCode.INVALID_MESSAGE,
    });
    expect(update).not.toHaveBeenCalled();
});
