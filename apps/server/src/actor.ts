import { wsClientMessageSchema } from '@vkara/validators/ws/client-message';
import {
    applyTvRestoreToRoom,
    ErrorCode,
    isValidRoomId,
    noteSocketClosed,
    pruneStaleMembers,
    reduceRoom,
    toPublicRoom,
    type Participant,
    type Room,
    type ServerMessage,
} from '@vkara/room';
import type { YouTubeVideo } from '@vkara/youtube';
import type { ClientMessage } from '@vkara/validators/ws/client-message';

import {
    hashSecret,
    mintDevice,
    randomRoomCode,
    secretsMatch,
    type DeviceCredential,
} from './identity.ts';
import { createSlidingWindow } from './rate-limit.ts';
import { roomKey, type RoomStore } from './store.ts';

const FAILED_JOIN_LIMIT = 10;
const FAILED_JOIN_WINDOW_MS = 60_000;
const EMPTY_ROOM_MS = 3_600_000;
const MAX_ROOM_ATTEMPTS = 30;
/** How often a playback tick rewrites the room snapshot used after a restart. */
export const ROOM_TTL_REFRESH_MS = 10 * 60 * 1000;
export const ROOM_TTL_SECONDS = 24 * 60 * 60;

export type Delivery = {
    target: 'self' | 'others' | 'all' | 'device';
    message: ServerMessage;
    deviceId?: string;
};

type Session = {
    ip: string;
    roomId?: string;
    deviceId?: string;
    send?: (payload: string) => void;
};

export type ActorDeps = {
    store: RoomStore;
    now?: () => number;
    embeddable?: (videoId: string) => Promise<boolean>;
    loadPlaylist?: (playlistUrlOrId: string) => Promise<YouTubeVideo[]>;
    roomCode?: () => string;
    mint?: () => DeviceCredential;
};

function error(code: ErrorCode): ServerMessage {
    return { type: 'errorWithCode', code };
}

function serialize(room: Room): string {
    const copy = structuredClone(room);
    copy.clients = [];
    delete copy.password;
    for (const participant of Object.values(copy.participants)) {
        participant.connectionIds = [];
    }
    return JSON.stringify(copy);
}

function revive(raw: string): Room | null {
    try {
        const parsed = JSON.parse(raw) as Room;
        if (!parsed || typeof parsed.id !== 'string') return null;
        parsed.clients ??= [];
        parsed.participants ??= {};
        return parsed;
    } catch {
        return null;
    }
}

export function createRoomActor(deps: ActorDeps) {
    const now = deps.now ?? (() => Date.now());
    const embeddable = deps.embeddable ?? (async () => true);
    const roomCode = deps.roomCode ?? randomRoomCode;
    const mint = deps.mint ?? mintDevice;
    const sessions = new Map<string, Session>();
    const lanes = new Map<string, Promise<void>>();
    const memory = new Map<string, Room>();
    const seen = new Map<string, string[]>();
    const ttlRefreshedAt = new Map<string, number>();
    const snapshotAt = new Map<string, number>();
    const failedJoins = createSlidingWindow(FAILED_JOIN_LIMIT, FAILED_JOIN_WINDOW_MS);

    function enqueue<T>(key: string, run: () => Promise<T>): Promise<T> {
        const previous = lanes.get(key) ?? Promise.resolve();
        const queued = previous.then(run, run);
        const tail = queued.then(
            () => undefined,
            () => undefined,
        );
        lanes.set(key, tail);
        void tail.finally(() => {
            if (lanes.get(key) === tail) lanes.delete(key);
        });
        return queued;
    }

    function messageType(raw: unknown): string | undefined {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
        const type = (raw as { type?: unknown }).type;
        return typeof type === 'string' ? type : undefined;
    }

    /** Room or create lane for a message. Ping stays off this lane. */
    function roomLane(session: Session, raw: unknown): string | null {
        const type = messageType(raw);
        if (type === 'ping') return null;
        if (type === 'createRoom') return 'create';
        if (type === 'joinRoom' || type === 'reJoinRoom') {
            const roomId = (raw as { roomId?: unknown }).roomId;
            return `room:${typeof roomId === 'string' ? roomId : ''}`;
        }
        if (session.roomId) return `room:${session.roomId}`;
        return null;
    }

    function idsInRoom(roomId: string | undefined): string[] {
        if (!roomId) return [];
        const ids: string[] = [];
        for (const [id, session] of sessions) {
            if (session.roomId === roomId) ids.push(id);
        }
        return ids;
    }

    function online(roomId: string): Set<string> {
        const ids = new Set<string>();
        for (const session of sessions.values()) {
            if (session.roomId === roomId && session.deviceId) ids.add(session.deviceId);
        }
        return ids;
    }

    function ttlDue(roomId: string): boolean {
        const refreshedAt = ttlRefreshedAt.get(roomId) ?? 0;
        return now() - refreshedAt >= ROOM_TTL_REFRESH_MS;
    }

    async function ensureTtl(roomId: string): Promise<void> {
        if (ttlRefreshedAt.has(roomId)) return;
        await touchTtl(roomId, true);
    }

    async function load(roomId: string): Promise<Room | null> {
        const cached = memory.get(roomId);
        if (cached) {
            await ensureTtl(roomId);
            return structuredClone(cached);
        }
        const raw = await deps.store.get(roomKey(roomId));
        if (!raw) return null;
        const room = revive(raw);
        if (!room) return null;
        memory.set(roomId, room);
        await ensureTtl(roomId);
        return room;
    }

    function markDurable(roomId: string): void {
        const stamp = now();
        ttlRefreshedAt.set(roomId, stamp);
        snapshotAt.set(roomId, stamp);
    }

    async function commit(room: Room): Promise<void> {
        await deps.store.set(roomKey(room.id), serialize(room), ROOM_TTL_SECONDS);
        memory.set(room.id, structuredClone(room));
        markDurable(room.id);
    }

    async function rememberClock(room: Room): Promise<void> {
        memory.set(room.id, room);
        const savedAt = snapshotAt.get(room.id) ?? 0;
        if (now() - savedAt < ROOM_TTL_REFRESH_MS) return;
        try {
            await deps.store.set(roomKey(room.id), serialize(room), ROOM_TTL_SECONDS);
            memory.set(room.id, structuredClone(room));
            markDurable(room.id);
        } catch {
            // The live room stays in memory. The next tick retries the snapshot.
        }
    }

    async function touchTtl(roomId: string, force = false): Promise<void> {
        if (!force && !ttlDue(roomId)) return;
        const live = memory.get(roomId);
        try {
            const kept = await deps.store.expire(roomKey(roomId), ROOM_TTL_SECONDS);
            if (kept === false) {
                if (!live) return;
                await commit(live);
                return;
            }
            ttlRefreshedAt.set(roomId, now());
        } catch {
            // The next message or sweep retries. Chat still reaches the other members.
        }
    }

    function seenBefore(roomId: string, messageId: string): boolean {
        return (seen.get(roomId) ?? []).includes(messageId);
    }

    function markSeen(roomId: string, messageId: string): void {
        const ids = seen.get(roomId) ?? [];
        if (ids.includes(messageId)) return;
        ids.push(messageId);
        seen.set(roomId, ids.slice(-200));
    }

    function publicRoom(room: Room): Omit<Room, 'clients'> {
        return toPublicRoom(room, online(room.id));
    }

    function roomUpdate(room: Room): ServerMessage {
        return { type: 'roomUpdate', room: publicRoom(room) };
    }

    function credential(device: DeviceCredential): ServerMessage {
        return { type: 'deviceCredential', deviceId: device.deviceId, secret: device.secret };
    }

    async function skipIds(videos: YouTubeVideo[]): Promise<string[]> {
        const skipped: string[] = [];
        for (const video of videos) {
            if (video.source === 'tiktok') break;
            if (await embeddable(video.id)) break;
            skipped.push(video.id);
            if (skipped.length >= 8) break;
        }
        return skipped;
    }

    function bind(session: Session, room: Room, deviceId: string): void {
        session.roomId = room.id;
        session.deviceId = deviceId;
        const participant = room.participants[deviceId];
        if (participant) participant.lastSeen = now();
    }

    function presentIdentity(
        room: Room | null,
        message: { deviceId?: string; deviceSecret?: string },
    ): { device: DeviceCredential; matched: boolean } {
        const existing = room && message.deviceId ? room.participants[message.deviceId] : undefined;
        if (
            existing?.secretHash &&
            message.deviceSecret &&
            secretsMatch(existing.secretHash, message.deviceSecret)
        ) {
            return {
                matched: true,
                device: {
                    deviceId: existing.deviceId,
                    secret: message.deviceSecret,
                    secretHash: existing.secretHash,
                },
            };
        }
        if (!room && message.deviceId && message.deviceSecret && message.deviceId.length >= 16) {
            return {
                matched: false,
                device: {
                    deviceId: message.deviceId,
                    secret: message.deviceSecret,
                    secretHash: hashSecret(message.deviceSecret),
                },
            };
        }
        return { matched: false, device: mint() };
    }

    function passwordOk(room: Room, password: string | undefined): boolean {
        const expected =
            room.passwordHash ?? (room.password ? hashSecret(room.password) : undefined);
        if (!expected) return true;
        if (!password) return false;
        return secretsMatch(expected, password);
    }

    async function reserve(room: Room, preferred?: string): Promise<boolean> {
        const candidates = preferred && isValidRoomId(preferred) ? [preferred] : [];
        for (let i = candidates.length; i < MAX_ROOM_ATTEMPTS; i += 1) {
            candidates.push(roomCode());
        }
        for (const id of candidates) {
            room.id = id;
            const reserved = await deps.store.setNx(roomKey(id), serialize(room), ROOM_TTL_SECONDS);
            if (!reserved) continue;
            memory.set(id, structuredClone(room));
            markDurable(id);
            return true;
        }
        return false;
    }

    function joinDeliveries(room: Room, device: DeviceCredential, minted: boolean): Delivery[] {
        const deliveries: Delivery[] = [];
        if (minted) deliveries.push({ target: 'self', message: credential(device) });
        deliveries.push({
            target: 'self',
            message: { type: 'roomJoined', yourId: device.deviceId, room: publicRoom(room) },
        });
        deliveries.push({ target: 'others', message: roomUpdate(room) });
        return deliveries;
    }

    async function create(
        session: Session,
        message: Extract<ClientMessage, { type: 'createRoom' }>,
    ): Promise<Delivery[]> {
        const { device } = presentIdentity(null, message);
        const participant: Participant = {
            deviceId: device.deviceId,
            displayName: message.displayName?.trim() || (message.isTvClient ? 'TV' : 'Host'),
            role: 'host',
            joinedAt: now(),
            lastSeen: now(),
            connectionIds: [],
            isTvConnection: Boolean(message.isTvClient),
            isAgent: false,
            secretHash: device.secretHash,
        };
        const room: Room = {
            id: '0000',
            passwordHash: message.password?.trim()
                ? hashSecret(message.password.trim())
                : undefined,
            clients: [],
            videoQueue: [],
            historyQueue: [],
            volume: 100,
            showQRInPlayer: true,
            captionsEnabled: false,
            captionsLanguage: 'vi',
            captionTracks: [],
            captionTracksVideoId: null,
            playingNow: null,
            autoPlayNext: false,
            autoPlayCandidate: null,
            lastActivity: now(),
            creatorId: device.deviceId,
            isPlaying: false,
            currentTime: 0,
            tiktokPhotoIndex: 0,
            tiktokPhotoMaxIndex: 0,
            locked: false,
            participants: { [device.deviceId]: participant },
            hostDeviceId: device.deviceId,
        };
        if (message.restore) applyTvRestoreToRoom(room, message.restore);
        const reserved = await reserve(room, message.restore ? message.preferredRoomId : undefined);
        if (!reserved) return [{ target: 'self', message: error(ErrorCode.INTERNAL_ERROR) }];
        bind(session, room, device.deviceId);
        const echoed = Boolean(
            message.deviceId && message.deviceSecret && message.deviceId.length >= 16,
        );
        const deliveries: Delivery[] = [];
        if (!echoed) deliveries.push({ target: 'self', message: credential(device) });
        deliveries.push({ target: 'self', message: { type: 'roomCreated', roomId: room.id } });
        deliveries.push({
            target: 'self',
            message: { type: 'roomJoined', yourId: device.deviceId, room: publicRoom(room) },
        });
        return deliveries;
    }

    async function join(
        session: Session,
        message: Extract<ClientMessage, { type: 'joinRoom' | 'reJoinRoom' }>,
    ): Promise<Delivery[]> {
        if (failedJoins.blocked(session.ip, now())) {
            return [{ target: 'self', message: error(ErrorCode.INCORRECT_PASSWORD) }];
        }
        if (!isValidRoomId(message.roomId)) {
            failedJoins.allow(session.ip, now());
            return [{ target: 'self', message: error(ErrorCode.INCORRECT_PASSWORD) }];
        }
        const room = await load(message.roomId);
        if (!room || !passwordOk(room, message.password)) {
            failedJoins.allow(session.ip, now());
            return [{ target: 'self', message: error(ErrorCode.INCORRECT_PASSWORD) }];
        }
        const { device, matched } = presentIdentity(room, message);
        if (room.locked && !matched) {
            return [{ target: 'self', message: error(ErrorCode.ROOM_LOCKED) }];
        }
        const existing = room.participants[device.deviceId];
        if (existing && matched) {
            existing.lastSeen = now();
            existing.isTvConnection = existing.isTvConnection || Boolean(message.isTvClient);
            if (message.displayName?.trim()) existing.displayName = message.displayName.trim();
        } else {
            room.participants[device.deviceId] = {
                deviceId: device.deviceId,
                displayName: message.displayName?.trim() || 'Guest',
                role: 'member',
                joinedAt: now(),
                lastSeen: now(),
                connectionIds: [],
                isTvConnection: Boolean(message.isTvClient),
                isAgent: false,
                secretHash: device.secretHash,
            };
        }
        room.lastActivity = now();
        delete room.emptySince;
        await commit(room);
        bind(session, room, device.deviceId);
        return joinDeliveries(room, device, !matched);
    }

    async function command(session: Session, message: ClientMessage): Promise<Delivery[]> {
        if (!session.roomId || !session.deviceId) {
            return [{ target: 'self', message: error(ErrorCode.NOT_IN_ROOM) }];
        }
        if (seenBefore(session.roomId, message.id)) {
            return [{ target: 'self', message: { type: 'ack', messageId: message.id } }];
        }
        const room = await load(session.roomId);
        if (!room) return [{ target: 'self', message: error(ErrorCode.NOT_IN_ROOM) }];

        let skipVideoIds: string[] = [];
        if (
            message.type === 'addVideo' ||
            message.type === 'playNow' ||
            message.type === 'addVideoAndMoveToTop'
        ) {
            if (message.video.source !== 'tiktok' && !(await embeddable(message.video.id))) {
                skipVideoIds = [message.video.id];
            }
        }
        if (message.type === 'addVideos') {
            const blocked = [];
            for (const video of message.videos) {
                if (video.source === 'tiktok') continue;
                if (!(await embeddable(video.id))) blocked.push(video.id);
            }
            skipVideoIds = blocked;
        }
        if (
            message.type === 'nextVideo' ||
            message.type === 'videoFinished' ||
            message.type === 'skipUnplayableVideo'
        ) {
            skipVideoIds = await skipIds(room.videoQueue);
            const candidate = room.autoPlayCandidate?.video;
            if (candidate && candidate.source !== 'tiktok' && !(await embeddable(candidate.id))) {
                skipVideoIds = [...skipVideoIds, candidate.id];
            }
        }

        if (message.type === 'importPlaylist') {
            if (!deps.loadPlaylist)
                return [{ target: 'self', message: error(ErrorCode.INVALID_MESSAGE) }];
            const videos = await deps.loadPlaylist(message.playlistUrlOrId);
            return command(session, {
                ...message,
                type: 'addVideos',
                videos: videos.slice(0, 200),
            });
        }

        const result = reduceRoom(room, message, {
            actorId: session.deviceId,
            now: now(),
            online: online(session.roomId),
            skipVideoIds,
        });
        if (!result.ok) return [{ target: 'self', message: error(result.code) }];
        if (result.effect?.type === 'close') {
            await deps.store.del(roomKey(room.id));
            memory.delete(room.id);
            ttlRefreshedAt.delete(room.id);
            snapshotAt.delete(room.id);
            markSeen(room.id, message.id);
            for (const other of sessions.values()) {
                if (other.roomId === room.id) {
                    other.roomId = undefined;
                    other.deviceId = undefined;
                }
            }
            return [{ target: 'all', message: { type: 'roomClosed', reason: 'closed' } }];
        }
        if (
            result.changed &&
            (message.type === 'syncPlaybackPosition' || message.type === 'syncTikTokPhotoIndex')
        ) {
            await rememberClock(result.room);
        } else if (result.changed) {
            await commit(result.room);
        } else {
            await touchTtl(room.id);
        }
        markSeen(session.roomId, message.id);
        const deliveries: Delivery[] = [
            { target: 'self', message: { type: 'ack', messageId: message.id } },
        ];
        if (result.changed && message.type === 'syncPlaybackPosition') {
            deliveries.push({
                target: 'all',
                message: {
                    type: 'currentTimeChanged',
                    currentTime: result.room.currentTime,
                    videoId: result.room.playingNow?.id ?? null,
                },
            });
        } else if (result.changed && message.type === 'syncTikTokPhotoIndex') {
            deliveries.push({
                target: 'all',
                message: {
                    type: 'tiktokPhotoIndexChanged',
                    index: result.room.tiktokPhotoIndex,
                    maxIndex: result.room.tiktokPhotoMaxIndex,
                    videoId: result.room.playingNow?.id ?? null,
                },
            });
        } else if (result.changed) {
            deliveries.push({ target: 'all', message: roomUpdate(result.room) });
        }
        if (result.effect?.type === 'kick') {
            deliveries.push({
                target: 'device',
                deviceId: result.effect.deviceId,
                message: { type: 'kicked', reason: 'Removed by host' },
            });
            for (const other of sessions.values()) {
                if (other.roomId === room.id && other.deviceId === result.effect.deviceId) {
                    other.roomId = undefined;
                    other.deviceId = undefined;
                }
            }
        }
        if (result.effect?.type === 'chat') {
            deliveries.push({
                target: 'all',
                message: {
                    type: 'message',
                    sender: session.deviceId,
                    content: result.effect.content,
                },
            });
        }
        if (result.effect?.type === 'replay')
            deliveries.push({ target: 'all', message: { type: 'replay' } });
        if (result.effect?.type === 'play')
            deliveries.push({ target: 'all', message: { type: 'play' } });
        if (result.effect?.type === 'pause')
            deliveries.push({ target: 'all', message: { type: 'pause' } });
        if (result.effect?.type === 'seek' && result.ok) {
            deliveries.push({
                target: 'all',
                message: {
                    type: 'currentTimeChanged',
                    currentTime: result.room.currentTime,
                    videoId: result.room.playingNow?.id ?? null,
                },
            });
        }
        if (message.type === 'leaveRoom' && session.roomId === room.id) {
            session.roomId = undefined;
            session.deviceId = undefined;
            deliveries.push({ target: 'self', message: { type: 'leftRoom' } });
        }
        return deliveries;
    }

    function send(id: string, peers: ReadonlySet<string>, deliveries: Delivery[]): Delivery[] {
        for (const delivery of deliveries) {
            const recipients =
                delivery.target === 'self'
                    ? [id]
                    : delivery.target === 'device'
                      ? [...peers].filter(
                            (peer) => sessions.get(peer)?.deviceId === delivery.deviceId,
                        )
                      : delivery.target === 'others'
                        ? [...peers].filter((peer) => peer !== id)
                        : [...peers];
            const payload = JSON.stringify(delivery.message);
            for (const recipient of recipients) {
                sessions.get(recipient)?.send?.(payload);
            }
        }
        return deliveries;
    }

    async function apply(id: string, current: Session, raw: unknown): Promise<Delivery[]> {
        const peers = new Set(idsInRoom(current.roomId));
        let deliveries: Delivery[];
        const parsed = wsClientMessageSchema.safeParse(raw);
        if (!parsed.success) {
            deliveries = [{ target: 'self', message: error(ErrorCode.INVALID_MESSAGE) }];
        } else {
            try {
                if (parsed.data.type === 'createRoom')
                    deliveries = await create(current, parsed.data);
                else if (parsed.data.type === 'joinRoom' || parsed.data.type === 'reJoinRoom') {
                    deliveries = await join(current, parsed.data);
                } else deliveries = await command(current, parsed.data);
            } catch {
                deliveries = [{ target: 'self', message: error(ErrorCode.INTERNAL_ERROR) }];
            }
        }
        if (current.roomId) {
            for (const peer of idsInRoom(current.roomId)) peers.add(peer);
        }
        return send(id, peers, deliveries);
    }

    return {
        attach(id: string, ip: string, send?: (payload: string) => void) {
            sessions.set(id, { ip, send });
        },
        async handle(id: string, raw: unknown): Promise<Delivery[]> {
            const session = sessions.get(id);
            if (!session) return [];
            if (messageType(raw) === 'ping') {
                return enqueue(`ping:${id}`, async () => {
                    const current = sessions.get(id);
                    if (!current) return [];
                    const parsed = wsClientMessageSchema.safeParse(raw);
                    if (!parsed.success || parsed.data.type !== 'ping') {
                        return send(id, new Set(), [
                            { target: 'self', message: error(ErrorCode.INVALID_MESSAGE) },
                        ]);
                    }
                    const deliveries = send(id, new Set(), [
                        { target: 'self', message: { type: 'pong' } },
                    ]);
                    const roomId = current.roomId;
                    if (roomId && ttlDue(roomId)) {
                        void enqueue(`room:${roomId}`, () => touchTtl(roomId));
                    }
                    return deliveries;
                });
            }
            return enqueue(`socket:${id}`, async () => {
                const current = sessions.get(id);
                if (!current) return [];
                const lane = roomLane(current, raw);
                const run = () => apply(id, current, raw);
                return lane ? enqueue(lane, run) : run();
            });
        },
        async detach(id: string) {
            const session = sessions.get(id);
            sessions.delete(id);
            if (!session?.roomId || !session.deviceId) return;
            const roomId = session.roomId;
            const deviceId = session.deviceId;
            await enqueue(`room:${roomId}`, async () => {
                const room = await load(roomId);
                if (!room) return;
                const result = noteSocketClosed(room, deviceId, now());
                if (!result.ok || !result.changed) return;
                try {
                    await commit(result.room);
                } catch {
                    memory.set(room.id, room);
                }
            });
        },
        async sweep() {
            const stamp = now();
            for (const [id] of [...memory.entries()]) {
                await enqueue(`room:${id}`, async () => {
                    await touchTtl(id);
                    const live = memory.get(id);
                    if (!live) return;
                    const pruned = pruneStaleMembers(live, { now: stamp, online: online(id) });
                    const next = pruned.ok ? pruned.room : live;
                    const emptyFor = next.emptySince ? stamp - next.emptySince : 0;
                    const noMembers = Object.keys(next.participants).length === 0;
                    if (noMembers && emptyFor >= EMPTY_ROOM_MS) {
                        await deps.store.del(roomKey(id));
                        memory.delete(id);
                        ttlRefreshedAt.delete(id);
                        snapshotAt.delete(id);
                        return;
                    }
                    if (pruned.ok && pruned.changed) {
                        try {
                            await commit(next);
                        } catch {
                            memory.set(id, live);
                        }
                    }
                });
            }
        },
        async readRoom(roomId: string) {
            return load(roomId);
        },
    };
}
