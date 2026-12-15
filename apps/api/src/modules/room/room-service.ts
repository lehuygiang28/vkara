import { randomUUID } from 'node:crypto';
import type { ElysiaWS } from 'elysia/ws';

import { cleanUpRoomField, generateRandomNumber, shuffleArray } from '@/utils/common';
import { roomLogger, createContextLogger } from '@/utils/logger';
import { DEFAULT_CAPTION_LANGUAGE, type CaptionTrack, type YouTubeVideo } from '@vkara/youtube';
import { getTikTokPhotoMaxIndex, isTikTokVideo } from '@vkara/tiktok';
import {
    ErrorCode,
    RoomError,
    shouldBroadcastPlaybackTime,
    acceptSyncPlaybackPositionTime,
    matchesPlaybackObservation,
    observePlayback,
    reconcileAutoPlay,
    type ClientInfo,
    type Participant,
    type Room,
    type ServerMessage,
} from '@vkara/room';
import { isValidRoomId, ROOM_ID_LENGTH } from '@vkara/room';
import type { ClientMessage, PlaybackObservation, TvRoomRestoreState } from '@vkara/validators/ws/client-message';
import { applyTvRestoreToRoom } from '@/modules/room/apply-tv-restore';
import { validateIdleBackgroundSettings } from '@/modules/room/idle-background-settings';
import { applyClaimHost } from '@/modules/room/participant-policy';
import {
    anyActiveRemoteHostSeat,
    handOffRemoteHost,
    issueResumeCredential,
    promoteConnectedRemoteHostIfNone,
    verifyResumeCredential,
    type StoredRoom,
} from './guest-resume';
import { upsertParticipant } from '@/modules/room/upsert-participant';
import { publishToRoom } from '@/modules/room/room-broadcast';
import {
    addVideoToRoom,
    addVideosToRoom,
    nextVideoInRoom,
    playVideoNowInRoom,
    setAutoPlayCandidateInRoom,
} from '@/modules/room/room-commands';
import {
    acceptPlaybackRequest,
    lastPlaybackBroadcastByRoom,
    recordPlaybackCommand,
    replayCurrentTrack,
    resetPlaybackOccurrence,
} from '@/modules/room/room-playback-state';
import { resolvePlaylistDetails } from '@/modules/youtube/fetch-playlist-details-cached';
import {
    checkEmbeddable,
    filterYouTubeVideosByEmbeddability,
} from '@/modules/youtube/resolve-embed-playability';
import { redis } from '@/redis';
import { joinTokenKey, mintJoinToken } from '@/modules/url-commands/join-token';
import { isOnceToken } from '@vkara/url-commands';
import {
    assertWsMintBudget,
    assertWsResumeBudget,
    RateLimitedError,
} from '@/modules/url-commands/http-guardrails';
import {
    isVideoAlreadyInRoom,
    mutateRoom,
    requireRoom,
    roomMutationAuthority,
} from '@/utils/room-store';

const serviceLogger = createContextLogger('RoomService');

const MAX_CAPTION_TRACKS = 64;
/** Mirrors `displayName` max length in packages/validators/src/ws/client-message.ts. */
const MAX_DISPLAY_NAME_LENGTH = 40;

function sanitizeDisplayName(value: string | undefined, fallback: string): string {
    const trimmed = value?.trim().slice(0, MAX_DISPLAY_NAME_LENGTH);
    return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

function makeDisplayName(isTvConnection: boolean, index: number): string {
    if (isTvConnection) return 'TV';
    // Prefer client-sent labels (model / user name). This is only a last-resort fallback.
    return `Remote #${Math.max(1, index)}`;
}

function pruneConnectionFromParticipant(participant: Participant | undefined, wsId: string): void {
    if (!participant) return;
    participant.connectionIds = participant.connectionIds.filter((id) => id !== wsId);
    participant.lastSeen = Date.now();
}

/**
 * Co-host helper: any participant whose `role === 'host'` can drive the room
 * (lock/unlock/closeRoom/queue control). `room.hostDeviceId` is just the
 * primary host used for sorting and legacy single-host code paths.
 */
function requireHost(room: Room, actorDeviceId: string, wsId: string): Participant {
    const actor = room.participants[actorDeviceId];
    if (
        !actor ||
        actor.role !== 'host' ||
        !room.clients.includes(wsId) ||
        !actor.connectionIds.includes(wsId)
    ) {
        throw new RoomError(ErrorCode.NOT_HOST);
    }
    return actor;
}

function promoteNewHost(room: Room, excludingDeviceId?: string): Participant | undefined {
    // Prefer an existing live co-host before falling back to the next member.
    const existingHost = Object.values(room.participants).find(
        (p) => p.deviceId !== excludingDeviceId && p.role === 'host' && p.connectionIds.length > 0,
    );
    if (existingHost) {
        room.hostDeviceId = existingHost.deviceId;
        return existingHost;
    }

    const candidates = Object.values(room.participants)
        .filter((p) => p.deviceId !== excludingDeviceId && p.connectionIds.length > 0 && !p.isAgent)
        .sort((a, b) => a.joinedAt - b.joinedAt);
    const newHost = candidates[0];
    if (!newHost) return undefined;
    room.hostDeviceId = newHost.deviceId;
    newHost.role = 'host';
    // Demote only the departed primary host id slot — co-hosts are preserved.
    Object.values(room.participants).forEach((p) => {
        if (p.deviceId === excludingDeviceId && p.role === 'host') {
            p.role = 'member';
        }
    });
    return newHost;
}

function clampCaptionTracks(tracks: CaptionTrack[]): CaptionTrack[] {
    return tracks.slice(0, MAX_CAPTION_TRACKS).map((track) => ({
        languageCode: track.languageCode.slice(0, 16),
        displayName: track.displayName.slice(0, 120),
        kind: track.kind?.slice(0, 16),
    }));
}

export type RoomServiceDeps = {
    wsConnections: Map<string, ElysiaWS>;
    sendToClient: (ws: ElysiaWS, message: ServerMessage) => void;
};

function normalizeRoomPassword(password?: string): string | undefined {
    const trimmed = password?.trim();
    return trimmed ? trimmed : undefined;
}

function broadcastRoomState(roomId: string, room: Room): void {
    publishToRoom(roomId, { type: 'roomUpdate', room: cleanUpRoomField(room) });
}

function maybePromotePhoneAfterExplicitLeaveGuestRoom(
    room: StoredRoom,
    leavingParticipant: Participant | undefined,
    isConnected: (id: string) => boolean,
): void {
    if (!room.guestSession) return;
    if (leavingParticipant?.role !== 'host') return;
    promoteConnectedRemoteHostIfNone(room, Object.values(room.participants), isConnected);
}

async function getClientInfo(wsId: string): Promise<ClientInfo | null> {
    const clientInfo = await redis.hgetall(`client:${wsId}`);
    if (!clientInfo.roomId) return null;
    return {
        id: wsId,
        roomId: clientInfo.roomId,
        deviceId: clientInfo.deviceId || undefined,
    };
}

async function validateClientInRoom(ws: ElysiaWS): Promise<string> {
    const binding = await getClientInfo(ws.id);
    if (!binding?.roomId) {
        throw new RoomError(ErrorCode.NOT_IN_ROOM);
    }
    const room = await requireRoom(binding.roomId);
    if (
        !room.clients.includes(ws.id) ||
        (room.guestSession &&
            (!binding.deviceId ||
                !room.participants[binding.deviceId]?.connectionIds.includes(ws.id)))
    ) {
        throw new RoomError(ErrorCode.NOT_IN_ROOM);
    }
    return binding.roomId;
}

async function roomIdExists(roomId: string): Promise<boolean> {
    return Boolean(await redis.exists(`room:${roomId}`));
}

export function createRoomService({ wsConnections, sendToClient }: RoomServiceDeps) {
    async function leaveCurrentRoom(
        ws: ElysiaWS,
        opts: { removeParticipant?: boolean } = {},
    ): Promise<string | null> {
        const clientInfo = await getClientInfo(ws.id);
        if (!clientInfo?.roomId) return null;

        const { roomId } = clientInfo;
        const leavingDeviceId = clientInfo.deviceId ?? `anon-${ws.id}`;
        const removeParticipant = opts.removeParticipant === true;

        // When the user explicitly leaves (vs. an unexpected ws drop) we evict the
        // whole device from the participant list so it disappears from the panel.
        // Multi-tab siblings of the same device also lose their seat here; the ws
        // close handler downstream only prunes the connectionId, keeping the
        // participant offline so it can reconnect to a locked room (rejoin).
        const evictedClientIds: string[] = [];
        const room = await mutateRoom(
            roomId,
            (room) => {
                evictedClientIds.length = 0;
                const leavingParticipant = room.participants[leavingDeviceId];
                if (!room.clients.includes(ws.id)) return;
                if (removeParticipant) {
                    const affected = leavingParticipant?.connectionIds ?? [ws.id];
                    evictedClientIds.push(...affected);
                    room.clients = room.clients.filter((id) => !affected.includes(id));
                    if (leavingParticipant) leavingParticipant.connectionIds = [];
                    const isConnected = (id: string) =>
                        room.clients.includes(id) && wsConnections.has(id);
                    const abandoningPhoneOwner = Boolean(
                        room.guestSession &&
                            leavingParticipant &&
                            leavingDeviceId === room.hostDeviceId &&
                            !leavingParticipant.isTvConnection,
                    );
                    const participants = Object.values(room.participants);
                    if (
                        !anyActiveRemoteHostSeat(
                            room,
                            participants.filter((p) => p !== leavingParticipant),
                            isConnected,
                        )
                    ) {
                        handOffRemoteHost(participants, leavingParticipant, isConnected);
                    }
                    if (abandoningPhoneOwner && leavingParticipant) {
                        leavingParticipant.role = 'member';
                    }
                    maybePromotePhoneAfterExplicitLeaveGuestRoom(
                        room,
                        leavingParticipant,
                        isConnected,
                    );
                    delete room.participants[leavingDeviceId];
                    if (room.guestSession) delete room.guestSession.seats[leavingDeviceId];
                    if (abandoningPhoneOwner) {
                        const livePhoneHost = Object.values(room.participants).find(
                            (p) =>
                                p.role === 'host' &&
                                !p.isTvConnection &&
                                !p.isAgent &&
                                p.connectionIds.some(isConnected),
                        );
                        room.hostDeviceId = livePhoneHost?.deviceId ?? '';
                    }
                    if (room.clients.length === 0) {
                        room.emptySince = Date.now();
                    }
                } else {
                    room.clients = room.clients.filter((id) => id !== ws.id);
                    pruneConnectionFromParticipant(room.participants[leavingDeviceId], ws.id);
                    if (room.clients.length === 0) {
                        room.emptySince = Date.now();
                    }
                }
            },
            { unbind: () => (evictedClientIds.length ? evictedClientIds : [ws.id]) },
        );

        if (removeParticipant && evictedClientIds.length > 0) {
            for (const id of evictedClientIds) {
                const sibling = wsConnections.get(id);
                sibling?.unsubscribe(roomId);
                if (sibling && sibling.id !== ws.id)
                    sendToClient(sibling, {
                        type: 'leftRoom',
                        roomId,
                        participantId: leavingDeviceId,
                    });
            }
        }
        ws.unsubscribe(roomId);

        if (room.clients.length > 0) {
            broadcastRoomState(roomId, room);
            // Notify every live co-host — they need `youAreHost` to drive the UI,
            // regardless of which ones still hold the primary `hostDeviceId` slot.
            for (const participant of Object.values(room.participants)) {
                if (participant.role !== 'host') continue;
                for (const connectionId of participant.connectionIds) {
                    const hostWs = wsConnections.get(connectionId);
                    if (hostWs) {
                        sendToClient(hostWs, { type: 'youAreHost' });
                    }
                }
            }
        }

        roomLogger.info('Client left room', {
            clientId: ws.id,
            roomId,
            remainingClients: room.clients.length,
            leftDeviceId: leavingDeviceId,
            explicit: removeParticipant,
            evicted: evictedClientIds.length,
            newHost: room.hostDeviceId,
        });

        return roomId;
    }

    async function joinRoomInternal(
        ws: ElysiaWS,
        roomId: string,
        opts: {
            deviceId: string;
            isTvClient: boolean;
            displayName?: string;
            isRejoin?: boolean;
            isAgent?: boolean;
            resumeToken?: string;
            initialRoom?: StoredRoom;
            requestId?: string;
            expectedPassword?: string;
            expectedInstance?: string;
            inviteKey?: string;
        },
    ) {
        const clientInfo = await getClientInfo(ws.id);
        if (clientInfo && (clientInfo.roomId !== roomId || clientInfo.deviceId !== opts.deviceId)) {
            throw new RoomError(ErrorCode.ALREADY_IN_ROOM);
        }
        const credential = opts.resumeToken ? undefined : issueResumeCredential();
        const admit = (room: StoredRoom, invite?: string | null) => {
            if (opts.initialRoom && !room.guestSession)
                throw new RoomError(ErrorCode.INTERNAL_ERROR);
            const session = room.guestSession;
            const existing = room.participants[opts.deviceId];
            if (opts.resumeToken) {
                const seat = session?.seats[opts.deviceId];
                if (!existing || !seat || !verifyResumeCredential(seat.digest, opts.resumeToken)) {
                    throw new RoomError(ErrorCode.RESUME_DENIED);
                }
                const staleIds = existing.connectionIds.filter(
                    (id) => !wsConnections.has(id) && id !== ws.id,
                );
                existing.connectionIds = existing.connectionIds.filter(
                    (id) => !staleIds.includes(id),
                );
                room.clients = room.clients.filter((id) => !staleIds.includes(id));
            } else {
                if (room.locked) throw new RoomError(ErrorCode.ROOM_LOCKED);
                if (!opts.initialRoom && session?.instanceId !== opts.expectedInstance) {
                    throw new RoomError(ErrorCode.ROOM_NOT_FOUND);
                }
                if (opts.inviteKey) {
                    let invitedRoom: unknown;
                    try {
                        invitedRoom = invite ? JSON.parse(invite).roomId : undefined;
                    } catch {
                        throw new RoomError(ErrorCode.INCORRECT_PASSWORD);
                    }
                    if (invitedRoom !== roomId) throw new RoomError(ErrorCode.INCORRECT_PASSWORD);
                }
                if (
                    !opts.initialRoom &&
                    normalizeRoomPassword(room.password) !== opts.expectedPassword
                ) {
                    throw new RoomError(ErrorCode.INCORRECT_PASSWORD);
                }
                if (session && credential)
                    session.seats[opts.deviceId] = { digest: credential.digest };
            }
            if (!room.clients.includes(ws.id)) {
                room.clients.push(ws.id);
                delete room.emptySince;
            } else if (room.emptySince) {
                delete room.emptySince;
            }
            if (opts.deviceId && !room.participants[opts.deviceId]) {
                room.participants[opts.deviceId] = {
                    deviceId: opts.deviceId,
                    displayName: sanitizeDisplayName(
                        opts.displayName,
                        makeDisplayName(
                            opts.isTvClient,
                            Object.values(room.participants).filter((p) => !p.isTvConnection)
                                .length + 1,
                        ),
                    ),
                    role: 'member',
                    joinedAt: Date.now(),
                    lastSeen: Date.now(),
                    connectionIds: [],
                    isTvConnection: opts.isTvClient,
                    isAgent: Boolean(opts.isAgent),
                };
            }
            const participant = upsertParticipant(
                room,
                opts.deviceId,
                ws.id,
                existing?.isTvConnection ?? opts.isTvClient,
                opts.resumeToken ? undefined : opts.displayName,
                existing?.isAgent ?? opts.isAgent,
            );
            if (room.hostDeviceId === opts.deviceId) participant.role = 'host';
            if (
                !opts.resumeToken &&
                !opts.initialRoom &&
                session?.tvBootstrapAvailable &&
                !participant.isTvConnection &&
                !participant.isAgent
            ) {
                session.tvBootstrapAvailable = false;
                participant.role = 'host';
            } else if (
                !opts.initialRoom &&
                session &&
                !participant.isTvConnection &&
                !participant.isAgent &&
                participant.role !== 'host'
            ) {
                // Rule C applies to fresh joins and resumes. This member's own seat isn't a host seat.
                const isConnected = (id: string) =>
                    room.clients.includes(id) && wsConnections.has(id);
                if (
                    !anyActiveRemoteHostSeat(room, Object.values(room.participants), isConnected)
                ) {
                    participant.role = 'host';
                }
            }
        };
        const room = await mutateRoom(roomId, admit, {
            initialRoom: opts.initialRoom,
            isRejoin: opts.isRejoin,
            inviteKey: opts.inviteKey,
            bind: { socketId: ws.id, participantId: opts.deviceId },
        });

        ws.subscribe(roomId);
        sendToClient(ws, {
            type: 'roomJoined',
            yourId: ws.id,
            yourParticipantId: opts.deviceId,
            resumeToken: room.guestSession ? credential?.token : undefined,
            requestId: opts.requestId,
            room: cleanUpRoomField(room),
        });
        if (room.hostDeviceId === opts.deviceId) {
            sendToClient(ws, { type: 'youAreHost' });
        } else if (room.participants[opts.deviceId]?.role === 'host') {
            sendToClient(ws, { type: 'youAreHost' });
        }

        roomLogger.info('Client joined room', {
            clientId: ws.id,
            roomId,
            clientCount: room.clients.length,
            isCreator: room.creatorId === ws.id,
            deviceId: opts.deviceId,
            isTvClient: opts.isTvClient,
            role: room.participants[opts.deviceId]?.role,
        });
        return room;
    }

    async function generateAvailableRoomId(): Promise<string> {
        let roomId: string;
        let roomExists: boolean;

        do {
            roomId = generateRandomNumber({ digits: ROOM_ID_LENGTH }).toString();
            roomExists = await roomIdExists(roomId);
        } while (roomExists);

        return roomId;
    }

    async function resolveCreateRoomId(
        preferredRoomId?: string,
        restore?: TvRoomRestoreState,
    ): Promise<string> {
        if (
            restore &&
            preferredRoomId &&
            isValidRoomId(preferredRoomId) &&
            !(await roomIdExists(preferredRoomId))
        ) {
            return preferredRoomId;
        }

        if (restore && preferredRoomId && (await roomIdExists(preferredRoomId))) {
            roomLogger.debug('Preferred room id taken during TV recovery, using random id', {
                preferredRoomId,
            });
        }

        return generateAvailableRoomId();
    }

    async function createRoom(
        ws: ElysiaWS,
        options: {
            password?: string;
            preferredRoomId?: string;
            restore?: TvRoomRestoreState;
            deviceId?: string;
            isTvClient?: boolean;
            displayName?: string;
            requestId?: string;
        } = {},
    ) {
        if (await getClientInfo(ws.id)) throw new RoomError(ErrorCode.ALREADY_IN_ROOM);
        const deviceId = randomUUID();
        const isTvClient = options.isTvClient === true;
        const roomId = await resolveCreateRoomId(
            options.restore ? options.preferredRoomId : undefined,
            options.restore,
        );

        roomLogger.info(`Creating new room`, {
            roomId,
            creatorId: ws.id,
            deviceId,
            isTvClient,
            tvRecovery: Boolean(options.restore),
            preferredRoomId: options.restore ? options.preferredRoomId : undefined,
        });

        const room: StoredRoom = {
            id: roomId,
            password: normalizeRoomPassword(options.password),
            clients: [ws.id],
            videoQueue: [],
            historyQueue: [],
            volume: 100,
            showQRInPlayer: true,
            captionsEnabled: false,
            captionsLanguage: DEFAULT_CAPTION_LANGUAGE,
            captionTracks: [],
            captionTracksVideoId: null,
            playingNow: null,
            autoPlayNext: false,
            autoPlayCandidate: null,
            lastActivity: Date.now(),
            creatorId: ws.id,
            isPlaying: false,
            currentTime: 0,
            playbackEpoch: 0,
            latestPlaybackCommand: null,
            tiktokPhotoIndex: 0,
            tiktokPhotoMaxIndex: 0,
            locked: false,
            participants: {},
            hostDeviceId: deviceId,
            guestSession: { instanceId: randomUUID(), tvBootstrapAvailable: isTvClient, seats: {} },
        };

        if (options.restore) {
            applyTvRestoreToRoom(room, options.restore);
        }

        await joinRoomInternal(ws, roomId, {
            deviceId,
            isTvClient,
            displayName: options.displayName,
            initialRoom: room,
            requestId: options.requestId,
        });
        sendToClient(ws, { type: 'roomCreated', roomId });
    }

    async function joinRoom(
        ws: ElysiaWS,
        roomId: string,
        options: {
            password?: string;
            joinToken?: string;
            isRejoin?: boolean;
            deviceId?: string;
            isTvClient?: boolean;
            displayName?: string;
            isAgent?: boolean;
            resume?: Extract<ClientMessage, { type: 'reJoinRoom' }>['resume'];
            requestId?: string;
        } = {},
    ) {
        const isRejoin = options.isRejoin === true;
        const binding = await getClientInfo(ws.id);
        if (
            binding &&
            (binding.roomId !== roomId || binding.deviceId !== options.resume?.participantId)
        ) {
            throw new RoomError(ErrorCode.ALREADY_IN_ROOM);
        }
        if (isRejoin) {
            if (!options.resume || !isValidRoomId(roomId))
                throw new RoomError(ErrorCode.RESUME_DENIED);
            try {
                // Do not trust forwarded headers unless the ingress is explicitly trusted.
                await assertWsResumeBudget(redis, ws.remoteAddress || 'unknown');
                const room = await joinRoomInternal(ws, roomId, {
                    deviceId: options.resume.participantId,
                    resumeToken: options.resume.token,
                    isTvClient: options.isTvClient === true,
                    isRejoin: true,
                    requestId: options.requestId,
                });
                broadcastRoomState(roomId, room);
            } catch (error) {
                if (error instanceof RateLimitedError)
                    throw new RoomError(ErrorCode.RESUME_RATE_LIMITED);
                if (error instanceof RoomError && error.code === ErrorCode.REJOIN_ROOM_NOT_FOUND) {
                    throw new RoomError(ErrorCode.RESUME_DENIED);
                }
                throw error;
            }
            return;
        }
        const deviceId = randomUUID();
        const isTvClient = options.isTvClient === true;

        roomLogger.info(isRejoin ? 'Client rejoining room' : 'Client joining room', {
            clientId: ws.id,
            roomId,
            isRejoin,
            deviceId,
            isTvClient,
            isAgent: options.isAgent === true,
        });

        const room = await requireRoom(roomId, isRejoin);
        if (room.locked) throw new RoomError(ErrorCode.ROOM_LOCKED);

        const expectedPassword = normalizeRoomPassword(room.password);
        const usedJoinToken = Boolean(options.joinToken);
        if (options.joinToken) {
            if (!isOnceToken(options.joinToken)) {
                throw new RoomError(ErrorCode.INCORRECT_PASSWORD);
            }
        } else if (expectedPassword) {
            const providedPassword = normalizeRoomPassword(options.password) ?? '';
            if (providedPassword !== expectedPassword) {
                throw new RoomError(ErrorCode.INCORRECT_PASSWORD);
            }
        }

        const isAgent = options.isAgent === true || usedJoinToken;

        const updated = await joinRoomInternal(ws, roomId, {
            deviceId,
            isTvClient,
            displayName: options.displayName,
            isRejoin,
            isAgent,
            requestId: options.requestId,
            expectedPassword,
            expectedInstance: room.guestSession?.instanceId,
            inviteKey: options.joinToken ? joinTokenKey(options.joinToken) : undefined,
        });

        // Notify everyone else that participants changed.
        broadcastRoomState(roomId, updated);
    }

    async function resolveDeviceIdForWs(ws: ElysiaWS): Promise<string | null> {
        const clientInfo = await getClientInfo(ws.id);
        return clientInfo?.deviceId ?? null;
    }

    async function lockRoom(ws: ElysiaWS): Promise<void> {
        const roomId = await validateClientInRoom(ws);
        const deviceId = await resolveDeviceIdForWs(ws);
        if (!deviceId) {
            throw new RoomError(ErrorCode.NOT_IN_ROOM);
        }

        const room = await mutateRoom(roomId, (room) => {
            requireHost(room, deviceId, ws.id);
            room.locked = true;
            room.lockedAt = Date.now();
            room.lockedBy = deviceId;
        });

        broadcastRoomState(roomId, room);
        roomLogger.info('Room locked', { roomId, lockedBy: deviceId });
    }

    async function unlockRoom(ws: ElysiaWS): Promise<void> {
        const roomId = await validateClientInRoom(ws);
        const deviceId = await resolveDeviceIdForWs(ws);
        if (!deviceId) {
            throw new RoomError(ErrorCode.NOT_IN_ROOM);
        }

        const room = await mutateRoom(roomId, (room) => {
            requireHost(room, deviceId, ws.id);
            room.locked = false;
            delete room.lockedAt;
            delete room.lockedBy;
        });

        broadcastRoomState(roomId, room);
        roomLogger.info('Room unlocked', { roomId, unlockedBy: deviceId });
    }

    async function claimHost(ws: ElysiaWS): Promise<void> {
        const roomId = await validateClientInRoom(ws);
        const deviceId = await resolveDeviceIdForWs(ws);
        if (!deviceId) {
            throw new RoomError(ErrorCode.NOT_IN_ROOM);
        }

        const room = await mutateRoom(roomId, (room) => {
            if (room.guestSession) requireHost(room, deviceId, ws.id);
            else applyClaimHost(room, deviceId);
        });

        broadcastRoomState(roomId, room);
        sendToClient(ws, { type: 'youAreHost' });
    }

    async function promoteParticipant(ws: ElysiaWS, targetDeviceId: string): Promise<void> {
        const roomId = await validateClientInRoom(ws);
        const actorDeviceId = await resolveDeviceIdForWs(ws);
        if (!actorDeviceId) {
            throw new RoomError(ErrorCode.NOT_IN_ROOM);
        }
        if (targetDeviceId === actorDeviceId) {
            throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Cannot promote yourself');
        }

        const room = await mutateRoom(roomId, (room) => {
            requireHost(room, actorDeviceId, ws.id);
            const target = room.participants[targetDeviceId];
            if (!target) {
                throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Participant not found');
            }
            if (target.role === 'host') {
                throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Participant is already a host');
            }
            // Co-host: promote without stealing the primary hostDeviceId slot.
            target.role = 'host';
            target.lastSeen = Date.now();
        });

        // Pub/sub may not echo to the acting socket — send roomUpdate directly so the
        // host UI updates immediately (badge/menu) without waiting on a round-trip race.
        const roomPayload = cleanUpRoomField(room);
        broadcastRoomState(roomId, room);
        sendToClient(ws, { type: 'roomUpdate', room: roomPayload });
        const promoted = room.participants[targetDeviceId];
        if (promoted) {
            for (const connectionId of promoted.connectionIds) {
                const targetWs = wsConnections.get(connectionId);
                if (targetWs) {
                    sendToClient(targetWs, { type: 'youAreHost' });
                    sendToClient(targetWs, { type: 'roomUpdate', room: roomPayload });
                }
            }
        }
        roomLogger.info('Participant promoted', {
            roomId,
            actorDeviceId,
            targetDeviceId,
        });
    }

    async function demoteParticipant(ws: ElysiaWS, targetDeviceId: string): Promise<void> {
        const roomId = await validateClientInRoom(ws);
        const actorDeviceId = await resolveDeviceIdForWs(ws);
        if (!actorDeviceId) {
            throw new RoomError(ErrorCode.NOT_IN_ROOM);
        }
        if (targetDeviceId === actorDeviceId) {
            throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Cannot demote yourself');
        }

        const room = await mutateRoom(roomId, (room) => {
            requireHost(room, actorDeviceId, ws.id);
            const target = room.participants[targetDeviceId];
            if (!target) {
                throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Participant not found');
            }
            if (target.role !== 'host') {
                throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Participant is not a host');
            }
            if (targetDeviceId === room.hostDeviceId && room.guestSession) {
                throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Cannot demote the room owner');
            }
            const otherHosts = Object.values(room.participants).filter(
                (p) => p.deviceId !== targetDeviceId && p.role === 'host',
            );
            if (otherHosts.length === 0) {
                throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Cannot demote the last host');
            }
            target.role = 'member';
            target.lastSeen = Date.now();
            if (room.hostDeviceId === targetDeviceId) {
                promoteNewHost(room, targetDeviceId);
            }
        });

        const roomPayload = cleanUpRoomField(room);
        broadcastRoomState(roomId, room);
        sendToClient(ws, { type: 'roomUpdate', room: roomPayload });
        const demoted = room.participants[targetDeviceId];
        if (demoted) {
            for (const connectionId of demoted.connectionIds) {
                const targetWs = wsConnections.get(connectionId);
                if (targetWs) {
                    sendToClient(targetWs, { type: 'roomUpdate', room: roomPayload });
                }
            }
        }
        roomLogger.info('Participant demoted', {
            roomId,
            actorDeviceId,
            targetDeviceId,
            newHost: room.hostDeviceId,
        });
    }

    async function kickParticipant(ws: ElysiaWS, targetDeviceId: string): Promise<void> {
        const roomId = await validateClientInRoom(ws);
        const actorDeviceId = await resolveDeviceIdForWs(ws);
        if (!actorDeviceId) {
            throw new RoomError(ErrorCode.NOT_IN_ROOM);
        }
        if (targetDeviceId === actorDeviceId) {
            throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Cannot kick yourself');
        }

        let affectedClientIds: string[] = [];
        const reason = 'Removed by host';

        const room = await mutateRoom(
            roomId,
            (room) => {
                requireHost(room, actorDeviceId, ws.id);
                const liveTarget = room.participants[targetDeviceId];
                if (!liveTarget) {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Participant not found');
                }
                if (
                    liveTarget.isTvConnection ||
                    (room.guestSession && room.hostDeviceId === targetDeviceId)
                ) {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Cannot kick the TV device');
                }

                affectedClientIds = liveTarget.connectionIds;
                room.clients = room.clients.filter((id) => !affectedClientIds.includes(id));

                if (room.hostDeviceId === targetDeviceId) {
                    promoteNewHost(room, targetDeviceId);
                }
                delete room.participants[targetDeviceId];
                if (room.guestSession) delete room.guestSession.seats[targetDeviceId];
                if (room.clients.length === 0) {
                    room.emptySince = Date.now();
                }
            },
            { unbind: () => affectedClientIds },
        );
        for (const id of affectedClientIds) {
            const targetWs = wsConnections.get(id);
            if (targetWs) {
                targetWs.unsubscribe(roomId);
                sendToClient(targetWs, {
                    type: 'kicked',
                    reason,
                    roomId,
                    participantId: targetDeviceId,
                });
            }
        }

        if (room.clients.length > 0) {
            const roomPayload = cleanUpRoomField(room);
            broadcastRoomState(roomId, room);
            sendToClient(ws, { type: 'roomUpdate', room: roomPayload });
            for (const participant of Object.values(room.participants)) {
                if (participant.role !== 'host') continue;
                for (const connectionId of participant.connectionIds) {
                    const hostWs = wsConnections.get(connectionId);
                    if (hostWs) {
                        sendToClient(hostWs, { type: 'youAreHost' });
                    }
                }
            }
        }

        roomLogger.info('Participant kicked', {
            roomId,
            actorDeviceId,
            targetDeviceId,
            remainingClients: room.clients.length,
            newHost: room.hostDeviceId,
        });
    }

    async function setDisplayName(ws: ElysiaWS, displayName: string): Promise<void> {
        const trimmed = displayName.trim().slice(0, MAX_DISPLAY_NAME_LENGTH);
        if (!trimmed) {
            throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Display name cannot be empty');
        }

        const roomId = await validateClientInRoom(ws);
        const deviceId = await resolveDeviceIdForWs(ws);
        if (!deviceId) {
            throw new RoomError(ErrorCode.NOT_IN_ROOM);
        }

        const room = await mutateRoom(roomId, (room) => {
            const participant = room.participants[deviceId];
            if (!participant) {
                throw new RoomError(ErrorCode.NOT_IN_ROOM);
            }
            participant.displayName = trimmed;
            participant.lastSeen = Date.now();
        });

        broadcastRoomState(roomId, room);
    }

    async function leaveRoom(ws: ElysiaWS, requestId: string) {
        const roomId = await leaveCurrentRoom(ws, { removeParticipant: true });
        sendToClient(ws, { type: 'leftRoom', roomId: roomId ?? undefined, requestId });
    }

    async function closeRoom(
        roomId: string,
        reason = 'Room closed by host',
        authorize: (room: StoredRoom) => void = () => undefined,
    ) {
        const room = await mutateRoom(roomId, authorize, {
            remove: true,
            unbind: (room) => room.clients,
        });
        lastPlaybackBroadcastByRoom.delete(roomId);

        for (const clientId of room.clients) {
            const clientWs = wsConnections.get(clientId);
            if (clientWs) {
                clientWs.unsubscribe(roomId);
                sendToClient(clientWs, { type: 'roomClosed', reason, roomId });
            }
        }
    }

    async function mintJoinTokenForHost(ws: ElysiaWS): Promise<void> {
        const roomId = await validateClientInRoom(ws);
        const room = await requireRoom(roomId);
        const deviceId = await resolveDeviceIdForWs(ws);
        if (!deviceId) {
            throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Missing device id');
        }
        requireHost(room, deviceId, ws.id);
        try {
            await assertWsMintBudget(redis, roomId);
        } catch (error) {
            if (error instanceof RateLimitedError) {
                throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Too many join tokens');
            }
            throw error;
        }
        const minted = await mintJoinToken(redis, roomId);
        sendToClient(ws, {
            type: 'joinTokenMinted',
            joinToken: minted.joinToken,
            roomId: minted.roomId,
            exp: minted.exp,
        });
    }

    async function handleCloseRoom(ws: ElysiaWS) {
        const binding = await getClientInfo(ws.id);
        if (!binding?.roomId) throw new RoomError(ErrorCode.NOT_IN_ROOM);
        await closeRoom(binding.roomId, undefined, (room) => {
            if (!binding.deviceId) throw new RoomError(ErrorCode.NOT_HOST);
            requireHost(room, binding.deviceId, ws.id);
        });
    }

    async function addVideo(ws: ElysiaWS, video: YouTubeVideo): Promise<void> {
        const roomId = await validateClientInRoom(ws);
        await addVideoToRoom(roomId, video);
    }

    async function addVideos(ws: ElysiaWS, videos: YouTubeVideo[]): Promise<void> {
        const roomId = await validateClientInRoom(ws);
        await addVideosToRoom(roomId, videos);
    }

    async function applyPlaybackRequest(
        ws: ElysiaWS,
        message: Extract<ClientMessage, { type: 'seek' | 'replay' }>,
    ): Promise<void> {
        const roomId = await validateClientInRoom(ws);
        const participantId = roomMutationAuthority.getStore()?.participantId ?? ws.id;
        let applied = false;

        const room = await mutateRoom(roomId, (room) => {
            applied = acceptPlaybackRequest(room, message, participantId);
            if (!applied) return false;
            if (message.type === 'replay') {
                replayCurrentTrack(room, message.commandId);
            } else {
                room.currentTime = message.time;
                recordPlaybackCommand(room, 'seek', message.time, message.commandId);
            }
        });

        const command = room.latestPlaybackCommand;
        if (!applied || !command) return;
        if (message.type === 'replay') {
            lastPlaybackBroadcastByRoom.delete(roomId);
            broadcastRoomState(roomId, room);
            publishToRoom(roomId, { type: 'replay', command });
            return;
        }

        lastPlaybackBroadcastByRoom.set(roomId, { at: Date.now(), seconds: command.currentTime });
        publishToRoom(roomId, {
            type: 'playbackSeeked',
            currentTime: command.currentTime,
            videoId: command.videoId,
            sender: ws.id,
            command,
        });
    }

    async function playVideoNow(ws: ElysiaWS, video: YouTubeVideo) {
        const roomId = await validateClientInRoom(ws);
        await playVideoNowInRoom(roomId, video);
    }

    async function advanceToNextPlayable(
        ws: ElysiaWS,
        options: { archiveCurrent?: boolean } = {},
    ): Promise<void> {
        const roomId = await validateClientInRoom(ws);
        await nextVideoInRoom(roomId, options);
    }

    async function nextVideo(ws: ElysiaWS) {
        await advanceToNextPlayable(ws, { archiveCurrent: true });
    }

    async function skipUnplayableVideo(ws: ElysiaWS, videoId: string) {
        const roomId = await validateClientInRoom(ws);
        const snapshot = await requireRoom(roomId);

        if (snapshot.playingNow?.id && videoId && snapshot.playingNow.id !== videoId) {
            return;
        }

        await advanceToNextPlayable(ws, { archiveCurrent: false });

        publishToRoom(roomId, {
            type: 'errorWithCode',
            code: ErrorCode.VIDEO_NOT_EMBEDDABLE,
        });
    }

    async function setVolume(ws: ElysiaWS, volume: number): Promise<void> {
        const roomId = await validateClientInRoom(ws);
        const clamped = Math.min(100, Math.max(0, volume));

        const room = await mutateRoom(roomId, (room) => {
            room.volume = clamped;
        });

        broadcastRoomState(roomId, room);
        publishToRoom(roomId, { type: 'volumeChanged', volume: room.volume });
    }

    async function setShowQRInPlayer(ws: ElysiaWS, show: boolean): Promise<void> {
        const roomId = await validateClientInRoom(ws);

        const room = await mutateRoom(roomId, (room) => {
            room.showQRInPlayer = show;
        });

        broadcastRoomState(roomId, room);
    }

    async function setCaptionsEnabled(ws: ElysiaWS, enabled: boolean): Promise<void> {
        const roomId = await validateClientInRoom(ws);

        const room = await mutateRoom(roomId, (room) => {
            room.captionsEnabled = enabled;
        });

        broadcastRoomState(roomId, room);
    }

    async function setIdleBackgroundSettings(ws: ElysiaWS, settings: unknown): Promise<void> {
        const roomId = await validateClientInRoom(ws);
        const deviceId = await resolveDeviceIdForWs(ws);
        if (!deviceId) {
            throw new RoomError(ErrorCode.NOT_IN_ROOM);
        }

        const room = await mutateRoom(roomId, (room) => {
            requireHost(room, deviceId, ws.id);
            const next = validateIdleBackgroundSettings(settings, room.idleBackground);
            if (next) room.idleBackground = next;
            else delete room.idleBackground;
        });

        broadcastRoomState(roomId, room);
    }

    async function setAutoPlayNext(ws: ElysiaWS, enabled: boolean): Promise<void> {
        const roomId = await validateClientInRoom(ws);

        const room = await mutateRoom(roomId, (room) => {
            room.autoPlayNext = enabled;
            reconcileAutoPlay(room);
        });

        broadcastRoomState(roomId, room);
    }

    async function setAutoPlayCandidate(
        ws: ElysiaWS,
        video: YouTubeVideo,
        forVideoId: string,
    ): Promise<void> {
        const roomId = await validateClientInRoom(ws);
        await setAutoPlayCandidateInRoom(roomId, video, forVideoId);
    }

    async function setCaptionsLanguage(ws: ElysiaWS, languageCode: string): Promise<void> {
        const trimmed = languageCode.trim();
        if (!trimmed) {
            throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid captions language');
        }

        const roomId = await validateClientInRoom(ws);
        const room = await mutateRoom(roomId, (room) => {
            room.captionsLanguage = trimmed;
        });

        broadcastRoomState(roomId, room);
    }

    async function syncCaptionTracks(
        ws: ElysiaWS,
        videoId: string,
        tracks: CaptionTrack[],
    ): Promise<void> {
        const roomId = await validateClientInRoom(ws);
        const clamped = clampCaptionTracks(tracks);

        const room = await mutateRoom(roomId, (room) => {
            if (!room.playingNow || room.playingNow.id !== videoId) {
                return;
            }
            room.captionTracks = clamped;
            room.captionTracksVideoId = videoId;
        });

        broadcastRoomState(roomId, room);
    }

    async function play(ws: ElysiaWS) {
        const roomId = await validateClientInRoom(ws);
        const room = await mutateRoom(roomId, (room) => {
            room.isPlaying = true;
        });
        broadcastRoomState(roomId, room);
        publishToRoom(roomId, { type: 'play' });
    }

    async function pause(ws: ElysiaWS, observation: PlaybackObservation) {
        const roomId = await validateClientInRoom(ws);
        const room = await mutateRoom(roomId, (room) => {
            if (!matchesPlaybackObservation(room, observation)) {
                throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Playback changed before pause');
            }
            room.isPlaying = false;
        });
        broadcastRoomState(roomId, room);
        publishToRoom(roomId, { type: 'pause' });
    }

    async function tiktokNavigatePhoto(ws: ElysiaWS, index: number, videoId: string) {
        const roomId = await validateClientInRoom(ws);
        const targetIndex = Math.max(0, Math.floor(index));
        let playingVideoId: string | null = null;
        let maxIndex = 0;

        await mutateRoom(roomId, (room) => {
            if (!room.playingNow || room.playingNow.id !== videoId) {
                throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Photo navigation video mismatch');
            }
            const effectiveMax = getTikTokPhotoMaxIndex({
                video: room.playingNow,
                roomMaxIndex: room.tiktokPhotoMaxIndex,
            });
            if (effectiveMax > 0 && targetIndex > effectiveMax) {
                throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Photo index out of range');
            }
            room.tiktokPhotoIndex = targetIndex;
            room.tiktokPhotoMaxIndex = effectiveMax;
            playingVideoId = room.playingNow.id;
            maxIndex = effectiveMax;
        });

        publishToRoom(roomId, {
            type: 'tiktokPhotoIndexChanged',
            index: targetIndex,
            maxIndex,
            videoId: playingVideoId,
        });
    }

    async function syncTikTokPhotoIndex(
        ws: ElysiaWS,
        { index, maxIndex, videoId, observation }: Extract<ClientMessage, { type: 'syncTikTokPhotoIndex' }>,
    ) {
        const roomId = await validateClientInRoom(ws);
        const targetIndex = Math.max(0, Math.floor(index));
        const targetMaxIndex = Math.max(0, Math.floor(maxIndex), targetIndex);
        let accepted = false;

        const room = await mutateRoom(roomId, (room) => {
            accepted = false;
            if (room.playingNow?.id !== videoId || !matchesPlaybackObservation(room, observation)) return false;
            if (
                room.tiktokPhotoIndex === targetIndex &&
                room.tiktokPhotoMaxIndex === targetMaxIndex
            ) {
                return false;
            }
            room.tiktokPhotoIndex = targetIndex;
            room.tiktokPhotoMaxIndex = getTikTokPhotoMaxIndex({
                video: room.playingNow,
                roomMaxIndex: Math.max(room.tiktokPhotoMaxIndex, targetMaxIndex),
            });
            accepted = true;
        });

        if (!accepted) return;
        publishToRoom(roomId, {
            type: 'tiktokPhotoIndexChanged',
            index: room.tiktokPhotoIndex,
            maxIndex: getTikTokPhotoMaxIndex({
                video: room.playingNow,
                roomMaxIndex: room.tiktokPhotoMaxIndex,
            }),
            videoId,
            observation,
        });
    }

    async function syncPlaybackPosition(
        ws: ElysiaWS,
        { time, force, videoId, observation }: Extract<ClientMessage, { type: 'syncPlaybackPosition' }>,
    ) {
        const roomId = await validateClientInRoom(ws);
        let previousTime = 0;
        let acceptedTime: number | null = null;

        const room = await mutateRoom(roomId, (room) => {
            if (room.playingNow?.id !== videoId || !matchesPlaybackObservation(room, observation)) {
                acceptedTime = null;
                return false;
            }

            previousTime = room.currentTime;
            acceptedTime = acceptSyncPlaybackPositionTime(room.currentTime, time);
            if (acceptedTime === null) return false;
            room.currentTime = acceptedTime;
        });

        if (acceptedTime === null) {
            return;
        }

        const lastBroadcast = lastPlaybackBroadcastByRoom.get(roomId);
        if (!force && !shouldBroadcastPlaybackTime(lastBroadcast, acceptedTime, previousTime)) {
            return;
        }

        lastPlaybackBroadcastByRoom.set(roomId, { at: Date.now(), seconds: acceptedTime });
        publishToRoom(roomId, {
            type: 'currentTimeChanged',
            currentTime: acceptedTime,
            videoId,
            observation: observePlayback(room),
        });
    }

    async function moveVideoToTop(ws: ElysiaWS, videoId: string) {
        const roomId = await validateClientInRoom(ws);

        const room = await mutateRoom(roomId, (room) => {
            const videoForMove = room.videoQueue.find((v) => v.id === videoId);
            if (!videoForMove) {
                throw new RoomError(ErrorCode.VIDEO_NOT_FOUND, 'Video not found in queue');
            }
            room.videoQueue = room.videoQueue.filter((v) => v.id !== videoId);
            room.videoQueue.unshift(videoForMove);
        });

        broadcastRoomState(roomId, room);
    }

    async function shuffleQueue(ws: ElysiaWS) {
        const roomId = await validateClientInRoom(ws);
        const room = await mutateRoom(roomId, (room) => {
            room.videoQueue = shuffleArray(room.videoQueue);
        });
        broadcastRoomState(roomId, room);
    }

    async function clearQueue(ws: ElysiaWS) {
        const roomId = await validateClientInRoom(ws);
        const room = await mutateRoom(roomId, (room) => {
            room.videoQueue = [];
        });
        broadcastRoomState(roomId, room);
    }

    async function clearHistory(ws: ElysiaWS) {
        const roomId = await validateClientInRoom(ws);
        const room = await mutateRoom(roomId, (room) => {
            room.historyQueue = [];
        });
        broadcastRoomState(roomId, room);
    }

    async function removeVideoFromQueue(ws: ElysiaWS, videoId: string) {
        const roomId = await validateClientInRoom(ws);
        const room = await mutateRoom(roomId, (room) => {
            room.videoQueue = room.videoQueue.filter((v) => v.id !== videoId);
        });
        broadcastRoomState(roomId, room);
    }

    async function addVideoAndMoveToTop(ws: ElysiaWS, video: YouTubeVideo) {
        const roomId = await validateClientInRoom(ws);

        if (!isTikTokVideo(video) && !(await checkEmbeddable(redis, video.id))) {
            throw new RoomError(ErrorCode.VIDEO_NOT_EMBEDDABLE, 'Video is not embeddable');
        }

        const room = await mutateRoom(roomId, (room) => {
            if (room.playingNow?.id === video.id) {
                return;
            }

            if (isVideoAlreadyInRoom(room, video.id)) {
                room.videoQueue = room.videoQueue.filter((v) => v.id !== video.id);
            }

            if (!room.playingNow && room.videoQueue.length <= 0) {
                room.playingNow = video;
                room.isPlaying = true;
                room.currentTime = 0;
                resetPlaybackOccurrence(room);
                lastPlaybackBroadcastByRoom.delete(roomId);
            } else {
                room.videoQueue = [video, ...room.videoQueue];
            }
            reconcileAutoPlay(room);
        });

        broadcastRoomState(roomId, room);
    }

    async function importPlaylist(ws: ElysiaWS, playlistUrlOrId: string) {
        const roomId = await validateClientInRoom(ws);

        let videos: YouTubeVideo[];
        try {
            const details = await resolvePlaylistDetails(redis, playlistUrlOrId, {
                fetchAll: true,
                limit: 200,
                mode: 'refresh',
            });
            videos = details.videos;
        } catch (error) {
            serviceLogger.error('Import playlist failed', { error, playlistUrlOrId });
            throw new RoomError(
                ErrorCode.INVALID_MESSAGE,
                'Could not load playlist. Check the URL and try again.',
            );
        }

        if (videos.length === 0) {
            throw new RoomError(
                ErrorCode.VIDEO_NOT_FOUND,
                'Playlist is empty or could not be loaded.',
            );
        }

        const embeddableVideos = await filterYouTubeVideosByEmbeddability(redis, videos);

        if (embeddableVideos.length === 0) {
            throw new RoomError(
                ErrorCode.VIDEO_NOT_FOUND,
                'No embeddable videos found in this playlist.',
            );
        }

        const snapshot = await requireRoom(roomId);
        const shouldStartPlayback = !snapshot.playingNow;

        const room = await mutateRoom(roomId, (room) => {
            const existingIds = new Set([
                ...room.videoQueue.map((v) => v.id),
                ...(room.playingNow?.id ? [room.playingNow.id] : []),
            ]);
            const newVideos = embeddableVideos.filter((video) => !existingIds.has(video.id));

            room.videoQueue = [...room.videoQueue, ...newVideos];
            reconcileAutoPlay(room);
        });

        if (shouldStartPlayback && room.videoQueue.length > 0) {
            await advanceToNextPlayable(ws, { archiveCurrent: false });
            return;
        }

        broadcastRoomState(roomId, room);
    }

    async function handleMessage(ws: ElysiaWS, message: ClientMessage): Promise<void> {
        if (
            message.type === 'ping' ||
            message.type === 'createRoom' ||
            message.type === 'joinRoom' ||
            message.type === 'reJoinRoom' ||
            message.type === 'leaveRoom'
        ) {
            return dispatchMessage(ws, message);
        }
        const binding = await getClientInfo(ws.id);
        if (!binding?.roomId) throw new RoomError(ErrorCode.NOT_IN_ROOM);
        return roomMutationAuthority.run(
            {
                roomId: binding.roomId,
                socketId: ws.id,
                participantId: binding.deviceId,
            },
            () => dispatchMessage(ws, message),
        );
    }

    async function dispatchMessage(ws: ElysiaWS, message: ClientMessage): Promise<void> {
        if (message.requiresAck && message.id) {
            sendToClient(ws, { type: 'ack', messageId: message.id });
        }

        switch (message.type) {
            case 'ping':
                sendToClient(ws, { type: 'pong' });
                break;
            case 'createRoom':
                await createRoom(ws, {
                    password: message.password,
                    preferredRoomId: message.preferredRoomId,
                    restore: message.restore,
                    requestId: message.id,
                    isTvClient: message.isTvClient,
                    displayName: message.displayName,
                });
                break;
            case 'joinRoom':
                await joinRoom(ws, message.roomId, {
                    password: message.password,
                    joinToken: message.joinToken,
                    requestId: message.id,
                    isTvClient: message.isTvClient,
                    displayName: message.displayName,
                    isAgent: message.isAgent,
                });
                break;
            case 'reJoinRoom':
                await joinRoom(ws, message.roomId, {
                    password: message.password,
                    joinToken: message.joinToken,
                    isRejoin: true,
                    resume: message.resume,
                    requestId: message.id,
                    isTvClient: message.isTvClient,
                    displayName: message.displayName,
                    isAgent: message.isAgent,
                });
                break;
            case 'leaveRoom':
                await leaveRoom(ws, message.id);
                break;
            case 'mintJoinToken':
                await mintJoinTokenForHost(ws);
                break;
            case 'closeRoom':
                await handleCloseRoom(ws);
                break;
            case 'lockRoom':
                await lockRoom(ws);
                break;
            case 'unlockRoom':
                await unlockRoom(ws);
                break;
            case 'claimHost':
                await claimHost(ws);
                break;
            case 'kickParticipant':
                if (
                    typeof message.targetDeviceId !== 'string' ||
                    message.targetDeviceId.length === 0
                ) {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid device ID');
                }
                await kickParticipant(ws, message.targetDeviceId);
                break;
            case 'promoteParticipant':
                if (
                    typeof message.targetDeviceId !== 'string' ||
                    message.targetDeviceId.length === 0
                ) {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid device ID');
                }
                await promoteParticipant(ws, message.targetDeviceId);
                break;
            case 'demoteParticipant':
                if (
                    typeof message.targetDeviceId !== 'string' ||
                    message.targetDeviceId.length === 0
                ) {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid device ID');
                }
                await demoteParticipant(ws, message.targetDeviceId);
                break;
            case 'setDisplayName':
                if (typeof message.displayName !== 'string') {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid display name');
                }
                await setDisplayName(ws, message.displayName);
                break;
            case 'sendMessage': {
                const roomId = await validateClientInRoom(ws);
                publishToRoom(roomId, {
                    type: 'message',
                    sender: ws.id,
                    content: message.message,
                });
                break;
            }
            case 'addVideo':
                if (!message.video) {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Missing video data');
                }
                await addVideo(ws, message.video);
                break;
            case 'addVideos':
                await addVideos(ws, message.videos);
                break;
            case 'playNow':
                if (!message.video) {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Missing video data');
                }
                await playVideoNow(ws, message.video);
                break;
            case 'nextVideo':
                await nextVideo(ws);
                break;
            case 'setVolume':
                if (typeof message.volume !== 'number') {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid volume value');
                }
                await setVolume(ws, message.volume);
                break;
            case 'setShowQRInPlayer':
                if (typeof message.show !== 'boolean') {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid showQRInPlayer value');
                }
                await setShowQRInPlayer(ws, message.show);
                break;
            case 'setCaptionsEnabled':
                if (typeof message.enabled !== 'boolean') {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid captionsEnabled value');
                }
                await setCaptionsEnabled(ws, message.enabled);
                break;
            case 'setIdleBackgroundSettings':
                await setIdleBackgroundSettings(ws, message.settings);
                break;
            case 'setAutoPlayNext':
                if (typeof message.enabled !== 'boolean') {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid autoPlayNext value');
                }
                await setAutoPlayNext(ws, message.enabled);
                break;
            case 'setAutoPlayCandidate':
                await setAutoPlayCandidate(ws, message.video, message.forVideoId);
                break;
            case 'setCaptionsLanguage':
                if (typeof message.languageCode !== 'string') {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid captions language');
                }
                await setCaptionsLanguage(ws, message.languageCode);
                break;
            case 'syncCaptionTracks':
                if (typeof message.videoId !== 'string' || !Array.isArray(message.tracks)) {
                    throw new RoomError(
                        ErrorCode.INVALID_MESSAGE,
                        'Invalid caption tracks payload',
                    );
                }
                await syncCaptionTracks(ws, message.videoId, message.tracks);
                break;
            case 'replay':
                await applyPlaybackRequest(ws, message);
                break;
            case 'play':
                await play(ws);
                break;
            case 'pause':
                await pause(ws, message.observation);
                break;
            case 'seek':
                if (!Number.isFinite(message.time) || message.time < 0) {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid time value');
                }
                await applyPlaybackRequest(ws, message);
                break;
            case 'tiktokNavigatePhoto':
                if (typeof message.index !== 'number' || typeof message.videoId !== 'string') {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid photo navigation');
                }
                await tiktokNavigatePhoto(ws, message.index, message.videoId);
                break;
            case 'syncTikTokPhotoIndex':
                if (
                    typeof message.index !== 'number' ||
                    typeof message.maxIndex !== 'number' ||
                    typeof message.videoId !== 'string'
                ) {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid photo index sync');
                }
                await syncTikTokPhotoIndex(ws, message);
                break;
            case 'syncPlaybackPosition':
                if (typeof message.time !== 'number') {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid time value');
                }
                if (typeof message.videoId !== 'string' || message.videoId.length === 0) {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid video ID');
                }
                await syncPlaybackPosition(ws, message);
                break;
            case 'videoFinished':
                await nextVideo(ws);
                break;
            case 'skipUnplayableVideo':
                if (!message.videoId || typeof message.videoId !== 'string') {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid video ID');
                }
                await skipUnplayableVideo(ws, message.videoId);
                break;
            case 'moveToTop':
                if (!message.videoId || typeof message.videoId !== 'string') {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid video ID');
                }
                await moveVideoToTop(ws, message.videoId);
                break;
            case 'shuffleQueue':
                await shuffleQueue(ws);
                break;
            case 'clearQueue':
                await clearQueue(ws);
                break;
            case 'clearHistory':
                await clearHistory(ws);
                break;
            case 'removeVideoFromQueue':
                if (!message.videoId || typeof message.videoId !== 'string') {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid video ID');
                }
                await removeVideoFromQueue(ws, message.videoId);
                break;
            case 'addVideoAndMoveToTop':
                if (!message.video) {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Missing video data');
                }
                await addVideoAndMoveToTop(ws, message.video);
                break;
            case 'importPlaylist':
                if (!message.playlistUrlOrId || typeof message.playlistUrlOrId !== 'string') {
                    throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid playlist URL or ID');
                }
                await importPlaylist(ws, message.playlistUrlOrId);
                break;
            default:
                throw new RoomError(
                    ErrorCode.INVALID_MESSAGE,
                    `Unknown message type: ${(message as { type: string }).type}`,
                );
        }
    }

    return {
        closeRoom,
        handleMessage,
        leaveCurrentRoom,
    };
}

export type RoomService = ReturnType<typeof createRoomService>;
