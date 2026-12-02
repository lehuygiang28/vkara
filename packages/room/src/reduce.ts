import type { ClientMessage } from '@vkara/validators/ws/client-message';
import type { YouTubeVideo } from '@vkara/youtube';

import { acceptAutoPlayCandidate, autoPlayVideoToPromote, reconcileAutoPlay } from './auto-play.ts';
import { ErrorCode } from './errors.ts';
import {
    acceptSyncPlaybackPositionTime,
    isPlaybackPositionForActiveVideo,
} from './playback-sync.ts';
import type { Participant, Room } from './websocket.ts';

/** Offline participants older than this are removed when the room is unlocked. */
export const STALE_PARTICIPANT_TTL_MS = 5 * 60 * 1000;

/** While locked, keep offline allowlist entries so a reconnecting guest is not dropped. */
export const STALE_PARTICIPANT_LOCKED_TTL_MS = 24 * 60 * 60 * 1000;

export type ReduceContext = {
    actorId: string;
    now: number;
    /** Public ids with a live socket. Presence only. Role does not follow this set. */
    online: ReadonlySet<string>;
    /** Ids the server already decided are not embeddable. */
    skipVideoIds?: readonly string[];
};

export type ReduceEffect =
    | { type: 'close' }
    | { type: 'kick'; deviceId: string }
    | { type: 'chat'; content: string }
    | { type: 'replay' }
    | { type: 'play' }
    | { type: 'pause' }
    | { type: 'seek' };

export type ReduceResult =
    | { ok: false; code: ErrorCode }
    | { ok: true; room: Room; changed: boolean; effect?: ReduceEffect };

export function createParticipant(input: {
    deviceId: string;
    displayName: string;
    role: Participant['role'];
    now: number;
    secretHash: string;
    isTvConnection?: boolean;
    isAgent?: boolean;
}): Participant {
    return {
        deviceId: input.deviceId,
        displayName: input.displayName,
        role: input.role,
        joinedAt: input.now,
        lastSeen: input.now,
        connectionIds: [],
        isTvConnection: Boolean(input.isTvConnection),
        isAgent: Boolean(input.isAgent),
        secretHash: input.secretHash,
    };
}

export function createRoomDocument(input: {
    id: string;
    now: number;
    host: Participant;
    passwordHash?: string;
}): Room {
    return {
        id: input.id,
        passwordHash: input.passwordHash,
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
        lastActivity: input.now,
        creatorId: input.host.deviceId,
        isPlaying: false,
        currentTime: 0,
        tiktokPhotoIndex: 0,
        tiktokPhotoMaxIndex: 0,
        locked: false,
        participants: { [input.host.deviceId]: input.host },
        hostDeviceId: input.host.deviceId,
    };
}

/** Snapshot safe to send to every member. No secret, hash, password, or socket id. */
export function toPublicRoom(room: Room, online: ReadonlySet<string>): Omit<Room, 'clients'> {
    const participants: Record<string, Participant> = {};
    for (const [id, participant] of Object.entries(room.participants)) {
        const { secretHash: _secretHash, ...rest } = participant;
        participants[id] = {
            ...rest,
            connectionIds: online.has(id) ? ['online'] : [],
        };
    }
    const { clients: _clients, password: _password, passwordHash: _passwordHash, ...rest } = room;
    return {
        ...rest,
        participants,
        hasPassword: Boolean(room.passwordHash || room.password),
    };
}

function fail(code: ErrorCode): ReduceResult {
    return { ok: false, code };
}

function cloneRoom(room: Room): Room {
    return structuredClone(room);
}

function touch(room: Room, now: number): void {
    room.lastActivity = now;
    room.emptySince = undefined;
}

function actor(room: Room, actorId: string): Participant | undefined {
    return room.participants[actorId];
}

function requireMember(room: Room, actorId: string): Participant | ReduceResult {
    const participant = actor(room, actorId);
    if (!participant) return fail(ErrorCode.NOT_IN_ROOM);
    return participant;
}

function requireHost(room: Room, actorId: string): Participant | ReduceResult {
    const participant = requireMember(room, actorId);
    if ('ok' in participant) return participant;
    if (participant.role !== 'host') return fail(ErrorCode.NOT_HOST);
    return participant;
}

function isFailure(value: Participant | ReduceResult): value is ReduceResult {
    return 'ok' in value;
}

function promoteReplacement(room: Room, excludingId: string, online: ReadonlySet<string>): void {
    const remaining = Object.values(room.participants).filter((p) => p.deviceId !== excludingId);
    const liveHost = remaining.find(
        (p) => p.role === 'host' && online.has(p.deviceId) && !p.isAgent,
    );
    if (liveHost) {
        room.hostDeviceId = liveHost.deviceId;
        return;
    }
    const candidates = remaining
        .filter((p) => !p.isAgent)
        .sort((a, b) => {
            const aOnline = online.has(a.deviceId) ? 0 : 1;
            const bOnline = online.has(b.deviceId) ? 0 : 1;
            if (aOnline !== bOnline) return aOnline - bOnline;
            return a.joinedAt - b.joinedAt;
        });
    const next = candidates[0];
    if (!next) {
        room.hostDeviceId = '';
        return;
    }
    next.role = 'host';
    room.hostDeviceId = next.deviceId;
}

function containsVideo(room: Room, videoId: string): boolean {
    return room.playingNow?.id === videoId || room.videoQueue.some((video) => video.id === videoId);
}

function startOrEnqueue(room: Room, video: YouTubeVideo): void {
    room.videoQueue = room.videoQueue.filter((item) => item.id !== video.id);
    room.historyQueue = room.historyQueue.filter((item) => item.id !== video.id);
    if (!room.playingNow) {
        room.playingNow = video;
        room.isPlaying = true;
        room.currentTime = 0;
        room.tiktokPhotoIndex = 0;
        room.tiktokPhotoMaxIndex = 0;
        room.captionTracks = [];
        room.captionTracksVideoId = video.id;
        return;
    }
    room.videoQueue.push(video);
}

function advance(
    room: Room,
    finishedVideoId: string | null,
    skipVideoIds: readonly string[],
    now: number,
): void {
    if (finishedVideoId && room.playingNow && room.playingNow.id !== finishedVideoId) {
        return;
    }
    if (room.playingNow) {
        room.historyQueue = [
            room.playingNow,
            ...room.historyQueue.filter((video) => video.id !== room.playingNow!.id),
        ];
    }
    const skipped = new Set(skipVideoIds);
    const videoQueue = room.videoQueue.filter((video) => !skipped.has(video.id));
    const candidate = autoPlayVideoToPromote(room, finishedVideoId);
    const next = videoQueue[0] ?? (candidate && !skipped.has(candidate.id) ? candidate : null);
    room.videoQueue = next ? videoQueue.filter((video) => video.id !== next.id) : videoQueue;
    if (next) {
        room.playingNow = next;
        room.isPlaying = true;
        room.currentTime = 0;
        room.tiktokPhotoIndex = 0;
        room.tiktokPhotoMaxIndex = 0;
        room.captionTracks = [];
        room.captionTracksVideoId = next.id;
    } else {
        room.playingNow = null;
        room.isPlaying = false;
        room.currentTime = 0;
    }
    reconcileAutoPlay(room);
    touch(room, now);
}

function needsEmbed(video: YouTubeVideo): boolean {
    return video.source !== 'tiktok';
}

export function reduceRoom(room: Room, command: ClientMessage, ctx: ReduceContext): ReduceResult {
    const next = cloneRoom(room);
    const skipVideoIds = ctx.skipVideoIds ?? [];

    switch (command.type) {
        case 'ping':
        case 'mintJoinToken':
            return { ok: true, room, changed: false };
        case 'leaveRoom': {
            const member = requireMember(next, ctx.actorId);
            if (isFailure(member)) return member;
            const wasHost = member.role === 'host' && next.hostDeviceId === ctx.actorId;
            delete next.participants[ctx.actorId];
            if (wasHost || !next.participants[next.hostDeviceId]) {
                promoteReplacement(next, ctx.actorId, ctx.online);
            }
            if (Object.keys(next.participants).length === 0) {
                next.emptySince = ctx.now;
            }
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'closeRoom': {
            const host = requireHost(next, ctx.actorId);
            if (isFailure(host)) return host;
            return { ok: true, room: next, changed: true, effect: { type: 'close' } };
        }
        case 'lockRoom': {
            const host = requireHost(next, ctx.actorId);
            if (isFailure(host)) return host;
            next.locked = true;
            next.lockedAt = ctx.now;
            next.lockedBy = ctx.actorId;
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'unlockRoom': {
            const member = requireMember(next, ctx.actorId);
            if (isFailure(member)) return member;
            next.locked = false;
            delete next.lockedAt;
            delete next.lockedBy;
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'claimHost': {
            const member = requireMember(next, ctx.actorId);
            if (isFailure(member)) return member;
            if (member.role !== 'host') return fail(ErrorCode.NOT_HOST);
            return { ok: true, room, changed: false };
        }
        case 'kickParticipant': {
            const host = requireHost(next, ctx.actorId);
            if (isFailure(host)) return host;
            if (command.targetDeviceId === ctx.actorId) return fail(ErrorCode.INVALID_MESSAGE);
            const target = next.participants[command.targetDeviceId];
            if (!target) return fail(ErrorCode.INVALID_MESSAGE);
            if (target.isTvConnection) return fail(ErrorCode.INVALID_MESSAGE);
            delete next.participants[command.targetDeviceId];
            if (next.hostDeviceId === command.targetDeviceId) {
                promoteReplacement(next, command.targetDeviceId, ctx.online);
            }
            touch(next, ctx.now);
            return {
                ok: true,
                room: next,
                changed: true,
                effect: { type: 'kick', deviceId: command.targetDeviceId },
            };
        }
        case 'promoteParticipant': {
            const host = requireHost(next, ctx.actorId);
            if (isFailure(host)) return host;
            const target = next.participants[command.targetDeviceId];
            if (!target || target.isAgent || target.role === 'host')
                return fail(ErrorCode.INVALID_MESSAGE);
            target.role = 'host';
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'demoteParticipant': {
            const host = requireHost(next, ctx.actorId);
            if (isFailure(host)) return host;
            const target = next.participants[command.targetDeviceId];
            if (!target || target.role !== 'host') return fail(ErrorCode.INVALID_MESSAGE);
            const otherHosts = Object.values(next.participants).filter(
                (p) => p.deviceId !== target.deviceId && p.role === 'host',
            );
            if (otherHosts.length === 0) return fail(ErrorCode.INVALID_MESSAGE);
            target.role = 'member';
            if (next.hostDeviceId === target.deviceId) {
                next.hostDeviceId = otherHosts[0]!.deviceId;
            }
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'setDisplayName': {
            const member = requireMember(next, ctx.actorId);
            if (isFailure(member)) return member;
            const name = command.displayName.trim();
            if (!name) return fail(ErrorCode.INVALID_MESSAGE);
            member.displayName = name;
            member.lastSeen = ctx.now;
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'sendMessage': {
            const member = requireMember(next, ctx.actorId);
            if (isFailure(member)) return member;
            return {
                ok: true,
                room,
                changed: false,
                effect: { type: 'chat', content: command.message },
            };
        }
        case 'addVideo':
        case 'playNow':
        case 'addVideoAndMoveToTop': {
            const member =
                command.type === 'addVideo'
                    ? requireMember(next, ctx.actorId)
                    : requireHost(next, ctx.actorId);
            if (isFailure(member)) return member;
            const video = command.video;
            if (needsEmbed(video) && skipVideoIds.includes(video.id)) {
                return fail(ErrorCode.VIDEO_NOT_EMBEDDABLE);
            }
            if (command.type === 'addVideo' && containsVideo(next, video.id)) {
                return fail(ErrorCode.ALREADY_IN_QUEUE);
            }
            if (command.type === 'playNow') {
                if (next.playingNow?.id === video.id) {
                    next.isPlaying = true;
                    next.currentTime = 0;
                    touch(next, ctx.now);
                    return { ok: true, room: next, changed: true, effect: { type: 'replay' } };
                }
                if (next.playingNow) {
                    next.historyQueue = [
                        next.playingNow,
                        ...next.historyQueue.filter((item) => item.id !== next.playingNow!.id),
                    ];
                }
                next.videoQueue = next.videoQueue.filter((item) => item.id !== video.id);
                next.playingNow = video;
                next.isPlaying = true;
                next.currentTime = 0;
                next.captionTracks = [];
                next.captionTracksVideoId = video.id;
                reconcileAutoPlay(next);
                touch(next, ctx.now);
                return { ok: true, room: next, changed: true };
            }
            if (command.type === 'addVideoAndMoveToTop' && next.playingNow) {
                next.videoQueue = [
                    video,
                    ...next.videoQueue.filter((item) => item.id !== video.id),
                ];
                touch(next, ctx.now);
                return { ok: true, room: next, changed: true };
            }
            startOrEnqueue(next, video);
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'addVideos': {
            const member = requireMember(next, ctx.actorId);
            if (isFailure(member)) return member;
            let added = 0;
            for (const video of command.videos) {
                if (needsEmbed(video) && skipVideoIds.includes(video.id)) continue;
                if (containsVideo(next, video.id)) continue;
                startOrEnqueue(next, video);
                added += 1;
            }
            if (added === 0) return fail(ErrorCode.ALREADY_IN_QUEUE);
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'removeVideoFromQueue': {
            const member = requireHost(next, ctx.actorId);
            if (isFailure(member)) return member;
            next.videoQueue = next.videoQueue.filter((video) => video.id !== command.videoId);
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'nextVideo': {
            const member = requireHost(next, ctx.actorId);
            if (isFailure(member)) return member;
            advance(next, next.playingNow?.id ?? null, skipVideoIds, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'videoFinished': {
            const member = requireHost(next, ctx.actorId);
            if (isFailure(member)) return member;
            if (!command.videoId || command.videoId !== next.playingNow?.id) {
                return { ok: true, room, changed: false };
            }
            advance(next, command.videoId, skipVideoIds, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'skipUnplayableVideo': {
            const member = requireHost(next, ctx.actorId);
            if (isFailure(member)) return member;
            if (command.videoId !== next.playingNow?.id) {
                return { ok: true, room, changed: false };
            }
            advance(next, command.videoId, skipVideoIds, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'setVolume': {
            const member = requireHost(next, ctx.actorId);
            if (isFailure(member)) return member;
            next.volume = Math.min(100, Math.max(0, command.volume));
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'setShowQRInPlayer': {
            const member = requireMember(next, ctx.actorId);
            if (isFailure(member)) return member;
            next.showQRInPlayer = command.show;
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'setCaptionsEnabled': {
            const member = requireMember(next, ctx.actorId);
            if (isFailure(member)) return member;
            next.captionsEnabled = command.enabled;
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'setAutoPlayNext': {
            const member = requireHost(next, ctx.actorId);
            if (isFailure(member)) return member;
            next.autoPlayNext = command.enabled;
            reconcileAutoPlay(next);
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'setAutoPlayCandidate': {
            const member = requireMember(next, ctx.actorId);
            if (isFailure(member)) return member;
            if (needsEmbed(command.video) && skipVideoIds.includes(command.video.id)) {
                return { ok: true, room, changed: false };
            }
            const before = JSON.stringify(next.autoPlayCandidate);
            acceptAutoPlayCandidate(next, command.video, command.forVideoId);
            if (JSON.stringify(next.autoPlayCandidate) === before) {
                return { ok: true, room, changed: false };
            }
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'setCaptionsLanguage': {
            const member = requireMember(next, ctx.actorId);
            if (isFailure(member)) return member;
            next.captionsLanguage = command.languageCode;
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'syncCaptionTracks': {
            const member = requireMember(next, ctx.actorId);
            if (isFailure(member)) return member;
            if (command.videoId !== next.playingNow?.id) {
                return { ok: true, room, changed: false };
            }
            next.captionTracks = command.tracks;
            next.captionTracksVideoId = command.videoId;
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'replay': {
            const member = requireHost(next, ctx.actorId);
            if (isFailure(member)) return member;
            next.currentTime = 0;
            next.isPlaying = true;
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true, effect: { type: 'replay' } };
        }
        case 'play': {
            const member = requireHost(next, ctx.actorId);
            if (isFailure(member)) return member;
            next.isPlaying = true;
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true, effect: { type: 'play' } };
        }
        case 'pause': {
            const member = requireHost(next, ctx.actorId);
            if (isFailure(member)) return member;
            next.isPlaying = false;
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true, effect: { type: 'pause' } };
        }
        case 'seek': {
            const member = requireHost(next, ctx.actorId);
            if (isFailure(member)) return member;
            next.currentTime = Math.max(0, command.time);
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true, effect: { type: 'seek' } };
        }
        case 'syncPlaybackPosition': {
            const member = requireHost(next, ctx.actorId);
            if (isFailure(member)) return member;
            if (!isPlaybackPositionForActiveVideo(next.playingNow?.id, command.videoId)) {
                return { ok: true, room, changed: false };
            }
            const accepted = command.force
                ? Math.max(0, Math.floor(command.time))
                : acceptSyncPlaybackPositionTime(next.currentTime, command.time);
            if (accepted === null || accepted === next.currentTime) {
                return { ok: true, room, changed: false };
            }
            next.currentTime = accepted;
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'moveToTop': {
            const member = requireHost(next, ctx.actorId);
            if (isFailure(member)) return member;
            const video = next.videoQueue.find((item) => item.id === command.videoId);
            if (!video) return fail(ErrorCode.VIDEO_NOT_FOUND);
            next.videoQueue = [video, ...next.videoQueue.filter((item) => item.id !== video.id)];
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'shuffleQueue': {
            const member = requireHost(next, ctx.actorId);
            if (isFailure(member)) return member;
            const queue = [...next.videoQueue];
            for (let i = queue.length - 1; i > 0; i -= 1) {
                const j = Math.floor(Math.random() * (i + 1));
                const swap = queue[i]!;
                queue[i] = queue[j]!;
                queue[j] = swap;
            }
            next.videoQueue = queue;
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'clearQueue': {
            const member = requireHost(next, ctx.actorId);
            if (isFailure(member)) return member;
            next.videoQueue = [];
            reconcileAutoPlay(next);
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'clearHistory': {
            const member = requireMember(next, ctx.actorId);
            if (isFailure(member)) return member;
            next.historyQueue = [];
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        case 'importPlaylist':
        case 'createRoom':
        case 'joinRoom':
        case 'reJoinRoom':
            return fail(ErrorCode.INVALID_MESSAGE);
        case 'tiktokNavigatePhoto':
        case 'syncTikTokPhotoIndex': {
            const member = requireHost(next, ctx.actorId);
            if (isFailure(member)) return member;
            if (command.videoId !== next.playingNow?.id) {
                return { ok: true, room, changed: false };
            }
            next.tiktokPhotoIndex = command.index;
            if (command.type === 'syncTikTokPhotoIndex') {
                next.tiktokPhotoMaxIndex = command.maxIndex;
            }
            touch(next, ctx.now);
            return { ok: true, room: next, changed: true };
        }
        default: {
            const _exhaustive: never = command;
            return _exhaustive;
        }
    }
}

/** Drop offline members past the grace window. Connected members stay, including the host. */
export function pruneStaleMembers(
    room: Room,
    ctx: Pick<ReduceContext, 'now' | 'online'>,
): ReduceResult {
    const ttl = room.locked ? STALE_PARTICIPANT_LOCKED_TTL_MS : STALE_PARTICIPANT_TTL_MS;
    const next = cloneRoom(room);
    let changed = false;
    for (const participant of Object.values(next.participants)) {
        if (ctx.online.has(participant.deviceId)) continue;
        if (ctx.now - participant.lastSeen < ttl) continue;
        delete next.participants[participant.deviceId];
        changed = true;
        if (next.hostDeviceId === participant.deviceId) {
            promoteReplacement(next, participant.deviceId, ctx.online);
        }
    }
    if (!changed) return { ok: true, room, changed: false };
    if (Object.keys(next.participants).length === 0) {
        next.emptySince = ctx.now;
    }
    return { ok: true, room: next, changed: true };
}

/** A dropped socket updates lastSeen and nothing else. Role stays. */
export function noteSocketClosed(room: Room, actorId: string, now: number): ReduceResult {
    const participant = room.participants[actorId];
    if (!participant) return { ok: true, room, changed: false };
    const next = cloneRoom(room);
    next.participants[actorId]!.lastSeen = now;
    next.participants[actorId]!.connectionIds = [];
    return { ok: true, room: next, changed: true };
}
