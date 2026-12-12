import { AsyncLocalStorage } from 'node:async_hooks';
import { isValidRoomId } from '@vkara/room';
import { ErrorCode, normalizePersistedRoom, RoomError, type Room } from '@vkara/room';
import type { StoredRoom } from '@/modules/room/guest-resume';

function normalizeStoredRoom(room: StoredRoom): void {
    const normalized = normalizePersistedRoom(room);
    if (!normalized) {
        return;
    }
    Object.assign(room, normalized);
    // A pre-ledger command cannot be proven current or safely deduplicated.
    if (room.latestPlaybackCommand && !room.playbackCommandLedger) {
        room.playbackEpoch = (room.playbackEpoch ?? 0) + 1;
        room.latestPlaybackCommand = null;
    }
}

import { redis } from '@/redis';

const ROOM_KEY_PREFIX = 'room:';
const MUTATION_MAX_RETRIES = 12;

export const roomMutationAuthority = new AsyncLocalStorage<{
    roomId: string;
    socketId: string;
    participantId?: string;
}>();

/** Scan Redis keys without blocking the server (unlike KEYS). */
export async function scanRedisKeys(pattern: string): Promise<string[]> {
    const keys: string[] = [];
    let cursor = '0';

    do {
        const [nextCursor, batch] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
        cursor = nextCursor;
        keys.push(...batch);
    } while (cursor !== '0');

    return keys;
}

function roomKey(roomId: string): string {
    return `${ROOM_KEY_PREFIX}${roomId}`;
}

export async function loadRoom(roomId: string): Promise<StoredRoom | null> {
    const roomData = await redis.get(roomKey(roomId));
    if (!roomData) return null;

    try {
        const room = JSON.parse(roomData) as StoredRoom;
        normalizeStoredRoom(room);
        return room;
    } catch {
        throw new RoomError(ErrorCode.INTERNAL_ERROR, 'Failed to parse room data');
    }
}

export async function requireRoom(roomId: string, isRejoin = false): Promise<StoredRoom> {
    if (!isValidRoomId(roomId)) {
        throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Room ID must be a valid 4-digit code');
    }

    const room = await loadRoom(roomId);
    if (!room) {
        throw new RoomError(isRejoin ? ErrorCode.REJOIN_ROOM_NOT_FOUND : ErrorCode.ROOM_NOT_FOUND);
    }

    return room;
}

export async function writeRoom(roomId: string, room: StoredRoom): Promise<void> {
    room.lastActivity = Date.now();
    await redis.set(roomKey(roomId), JSON.stringify(room));
}

/**
 * Optimistic read-modify-write via Redis WATCH/MULTI.
 * Safe across concurrent WebSocket handlers and API instances.
 * The mutator must stay synchronous — run async I/O (e.g. embeddable checks) before calling this.
 * Returning false skips the write and all transaction side effects.
 */
export async function mutateRoom(
    roomId: string,
    mutator: (room: StoredRoom, invite?: string | null) => void | false,
    options?: {
        isRejoin?: boolean;
        remove?: boolean;
        inviteKey?: string;
        initialRoom?: StoredRoom;
        bind?: { socketId: string; participantId: string };
        unbind?: (room: StoredRoom) => readonly string[];
    },
): Promise<StoredRoom> {
    const key = roomKey(roomId);

    if (!isValidRoomId(roomId)) {
        throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Room ID must be a valid 4-digit code');
    }

    // WATCH state belongs to the connection, not the room key.
    const transaction = redis.duplicate({
        autoResendUnfulfilledCommands: false,
        retryStrategy: () => null,
    });
    try {
        for (let attempt = 0; attempt < MUTATION_MAX_RETRIES; attempt++) {
            await transaction.watch(...(options?.inviteKey ? [key, options.inviteKey] : [key]));

            try {
                const roomData = await transaction.get(key);
                if (!roomData && !options?.initialRoom) {
                    await transaction.unwatch();
                    throw new RoomError(
                        options?.isRejoin
                            ? ErrorCode.REJOIN_ROOM_NOT_FOUND
                            : ErrorCode.ROOM_NOT_FOUND,
                    );
                }

                let room: StoredRoom;
                try {
                    if (options?.initialRoom) {
                        if (roomData)
                            throw new RoomError(ErrorCode.INTERNAL_ERROR, 'Room code taken');
                        room = structuredClone(options.initialRoom);
                    } else {
                        room = JSON.parse(roomData!) as StoredRoom;
                    }
                } catch {
                    await transaction.unwatch();
                    throw new RoomError(ErrorCode.INTERNAL_ERROR, 'Failed to parse room data');
                }

                normalizeStoredRoom(room);
                const actor = roomMutationAuthority.getStore();
                if (
                    actor &&
                    (actor.roomId !== roomId ||
                        !room.clients.includes(actor.socketId) ||
                        (room.guestSession &&
                            (!actor.participantId ||
                                !room.participants[actor.participantId]?.connectionIds.includes(
                                    actor.socketId,
                                ))))
                ) {
                    throw new RoomError(ErrorCode.NOT_IN_ROOM);
                }
                const invite = options?.inviteKey
                    ? await transaction.get(options.inviteKey)
                    : undefined;
                if (mutator(room, invite) === false) {
                    await transaction.unwatch();
                    return room;
                }
                normalizeStoredRoom(room);
                room.lastActivity = Date.now();

                const batch = transaction.multi();
                if (options?.remove) batch.del(key);
                else batch.set(key, JSON.stringify(room));
                if (options?.inviteKey) batch.del(options.inviteKey);
                if (options?.bind) {
                    batch.hset(
                        `client:${options.bind.socketId}`,
                        'roomId',
                        roomId,
                        'deviceId',
                        options.bind.participantId,
                    );
                }
                for (const id of options?.unbind?.(room) ?? []) {
                    batch.hdel(`client:${id}`, 'roomId', 'deviceId');
                }
                const execResult = await batch.exec();
                if (execResult !== null) {
                    const resultError = execResult.find(([error]) => error)?.[0];
                    if (resultError) throw resultError;
                    return room;
                }
            } catch (error) {
                await transaction.unwatch().catch(() => undefined);
                throw error;
            }
        }

        throw new RoomError(ErrorCode.INTERNAL_ERROR, 'Room update conflict, please retry');
    } finally {
        transaction.disconnect();
    }
}

export function isVideoAlreadyInRoom(room: Room, videoId: string): boolean {
    return room.videoQueue.some((video) => video.id === videoId) || room.playingNow?.id === videoId;
}
