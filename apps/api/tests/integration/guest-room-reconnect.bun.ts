import { expect, test } from 'bun:test';
import type { ElysiaWS } from 'elysia/ws';
import { ErrorCode, type ServerMessage } from '@vkara/room';
import { song } from './runtime-fixtures';

test('TV room reconnect, first remote, lock, leave and host handoff over real sockets', async () => {
    if (process.env.REDIS_HOST !== '127.0.0.1' || !process.env.REDIS_PORT) {
        throw new Error('Set REDIS_HOST=127.0.0.1 and REDIS_PORT to an isolated test Redis');
    }
    const { createRoomService, createRoomWsPlugin } = await import('@/plugins/room-ws.plugin');
    const { loadRoom } = await import('@/utils/room-store');
    const { redis } = await import('@/redis');
    const { bindRoomPublisher } = await import('@/modules/room/room-broadcast');
    const wsConnections = new Map<string, ElysiaWS>();
    const sendToClient = (ws: ElysiaWS, message: ServerMessage) => ws.send(JSON.stringify(message));
    const roomService = createRoomService({ wsConnections, sendToClient });
    const app = createRoomWsPlugin({ roomService, wsConnections, sendToClient }).listen({
        hostname: '127.0.0.1',
        port: 0,
    });
    bindRoomPublisher((topic, payload) => app.server?.publish(topic, payload));
    const sockets: WebSocket[] = [];
    const open = async () => {
        const ws = new WebSocket(`ws://127.0.0.1:${app.server!.port}/ws`);
        sockets.push(ws);
        const messages: ServerMessage[] = [];
        ws.addEventListener('message', (event) => messages.push(JSON.parse(String(event.data))));
        await new Promise<void>((resolve, reject) => {
            ws.addEventListener('open', () => resolve(), { once: true });
            ws.addEventListener('error', reject, { once: true });
        });
        return {
            ws,
            messages,
            async request<T extends ServerMessage['type']>(body: object, type: T) {
                const start = messages.length;
                ws.send(
                    JSON.stringify({ ...body, id: crypto.randomUUID(), timestamp: Date.now() }),
                );
                for (let attempt = 0; attempt < 200; attempt++) {
                    const result = messages.slice(start).find((message) => message.type === type);
                    if (result) return result as Extract<ServerMessage, { type: T }>;
                    await Bun.sleep(10);
                }
                throw new Error(
                    `Expected ${type}; received ${messages.slice(start).map((m) => m.type)}`,
                );
            },
        };
    };

    try {
        const tv = await open();
        const owner = await tv.request(
            { type: 'createRoom', isTvClient: true, password: 'party' },
            'roomJoined',
        );
        const roomId = owner.room.id;
        expect(owner.resumeToken).toBeString();
        expect(owner.yourParticipantId).toBe(owner.room.hostDeviceId);
        expect(owner.room).not.toHaveProperty('guestSession');
        expect(JSON.stringify(await loadRoom(roomId))).not.toContain(owner.resumeToken!);

        const stranger = await open();
        const malformed = await stranger.request(
            {
                type: 'reJoinRoom',
                roomId,
                resume: { participantId: owner.yourParticipantId, token: 'do-not-echo' },
            },
            'errorWithCode',
        );
        expect(malformed).toEqual({ type: 'errorWithCode', code: ErrorCode.INVALID_MESSAGE });
        const publicIdOnly = await stranger.request(
            { type: 'reJoinRoom', roomId, deviceId: owner.yourParticipantId, password: 'party' },
            'errorWithCode',
        );
        expect(publicIdOnly.code).toBe(ErrorCode.RESUME_DENIED);

        const remotes = await Promise.all([open(), open()]);
        const admissions = await Promise.all(
            remotes.map((remote) =>
                remote.request({ type: 'joinRoom', roomId, password: 'party' }, 'roomJoined'),
            ),
        );
        const hostIndex = admissions.findIndex(
            (join) => join.room.participants[join.yourParticipantId!]?.role === 'host',
        );
        expect(hostIndex).toBeGreaterThanOrEqual(0);
        const other = admissions[1 - hostIndex]!;
        expect(other.room.participants[other.yourParticipantId!]?.role).toBe('member');
        for (
            let attempt = 0;
            attempt < 200 && !tv.messages.some((message) => message.type === 'roomUpdate');
            attempt++
        ) {
            await Bun.sleep(10);
        }
        const updates = tv.messages.filter((message) => message.type === 'roomUpdate');
        expect(updates.length).toBeGreaterThan(0);
        expect(JSON.stringify(updates)).not.toContain('guestSession');
        for (const admission of admissions) {
            expect(admission.resumeToken).toBeString();
            expect(JSON.stringify(updates)).not.toContain(admission.resumeToken!);
        }
        const memberClose = await remotes[1 - hostIndex]!.request(
            { type: 'closeRoom' },
            'errorWithCode',
        );
        expect(memberClose.code).toBe(ErrorCode.NOT_HOST);

        const cohost = remotes[hostIndex]!;
        const original = admissions[hostIndex]!;
        cohost.ws.send(JSON.stringify({ type: 'lockRoom', id: 'lock', timestamp: Date.now() }));
        for (let attempt = 0; attempt < 200 && !(await loadRoom(roomId))?.locked; attempt++)
            await Bun.sleep(10);
        expect((await loadRoom(roomId))?.locked).toBe(true);
        cohost.ws.close();
        for (let attempt = 0; attempt < 200 && wsConnections.has(original.yourId); attempt++) {
            await Bun.sleep(10);
        }
        const offline = await loadRoom(roomId);
        expect(offline?.participants[original.yourParticipantId!]?.connectionIds).toEqual([]);
        expect(offline?.participants[other.yourParticipantId!]?.role).toBe('member');

        const reconnected = await open();
        const resume = { participantId: original.yourParticipantId!, token: original.resumeToken! };
        const restored = await reconnected.request(
            { type: 'reJoinRoom', roomId, resume },
            'roomJoined',
        );
        expect(restored.yourId).not.toBe(original.yourId);
        expect(restored.yourParticipantId).toBe(original.yourParticipantId);
        expect(restored.room.participants[resume.participantId]?.role).toBe('host');
        expect(restored.resumeToken).toBeUndefined();
        const crossRoom = await reconnected.request(
            { type: 'joinRoom', roomId: '0000' },
            'errorWithCode',
        );
        expect(crossRoom.code).toBe(ErrorCode.ALREADY_IN_ROOM);
        const sibling = await open();
        const siblingJoined = await sibling.request(
            { type: 'reJoinRoom', roomId, resume },
            'roomJoined',
        );
        expect(siblingJoined.yourParticipantId).toBe(resume.participantId);

        const video = {
            ...song('photo000001'),
            source: 'tiktok',
            type: 'photo',
            url: 'https://www.tiktok.com/@karaoke/photo/12345',
        };
        await tv.request({ type: 'playNow', video }, 'roomUpdate');
        const playbackEpoch = 1;
        const a = { type: 'replay', playbackEpoch, commandId: `${crypto.randomUUID()}:1` };
        await reconnected.request(a, 'replay');
        const b = await tv.request({ type: 'seek', time: 12, playbackEpoch, commandId: `${crypto.randomUUID()}:1` }, 'playbackSeeked');
        const pause = await reconnected.request(
            { type: 'pause', observation: { playbackEpoch, revision: 1 } }, 'errorWithCode',
        );
        expect(pause).toMatchObject({ code: ErrorCode.INVALID_MESSAGE, requestId: expect.any(String) });
        await sibling.request({ type: 'ping' }, 'pong');
        const start = sibling.messages.length;
        sibling.ws.send(JSON.stringify({ ...a, id: crypto.randomUUID(), timestamp: Date.now() }));
        await sibling.request({ type: 'ping' }, 'pong');
        expect(sibling.messages.slice(start)).toEqual([{ type: 'pong' }]);
        expect(await loadRoom(roomId)).toMatchObject({ currentTime: 12, isPlaying: true, latestPlaybackCommand: b.command });

        await reconnected.request({ type: 'leaveRoom' }, 'leftRoom');
        const siblingDenied = await sibling.request({ type: 'closeRoom' }, 'errorWithCode');
        expect(siblingDenied.code).toBe(ErrorCode.NOT_IN_ROOM);
        expect((await loadRoom(roomId))?.participants[other.yourParticipantId!]?.role).toBe('host');
        const denied = await reconnected.request(
            { type: 'reJoinRoom', roomId, resume },
            'errorWithCode',
        );
        expect(denied.code).toBe(ErrorCode.RESUME_DENIED);
        const ownerResume = { participantId: owner.yourParticipantId!, token: owner.resumeToken! };
        const remaining = remotes[1 - hostIndex]!;
        await tv.request(
            { type: 'demoteParticipant', targetDeviceId: other.yourParticipantId },
            'roomUpdate',
        );
        const demotedClose = await remaining.request({ type: 'closeRoom' }, 'errorWithCode');
        expect(demotedClose.code).toBe(ErrorCode.NOT_HOST);
        await tv.request(
            { type: 'promoteParticipant', targetDeviceId: other.yourParticipantId },
            'roomUpdate',
        );
        await tv.request({ type: 'leaveRoom' }, 'leftRoom');
        const ownerDenied = await tv.request(
            { type: 'reJoinRoom', roomId, resume: ownerResume, isTvClient: true },
            'errorWithCode',
        );
        expect(ownerDenied.code).toBe(ErrorCode.RESUME_DENIED);
        await remaining.request({ type: 'closeRoom' }, 'roomClosed');
        expect(await loadRoom(roomId)).toBeNull();
        const afterClose = await tv.request(
            { type: 'reJoinRoom', roomId, resume: ownerResume },
            'errorWithCode',
        );
        expect(afterClose.code).toBe(ErrorCode.RESUME_DENIED);
        const restoredCode = await stranger.request(
            {
                type: 'createRoom',
                isTvClient: false,
                preferredRoomId: roomId,
                restore: {
                    videoQueue: [],
                    playingNow: null,
                    isPlaying: false,
                    currentTime: 0,
                    volume: 100,
                    showQRInPlayer: true,
                    captionsEnabled: false,
                    captionsLanguage: 'en',
                    captionTracks: [],
                    captionTracksVideoId: null,
                    tiktokPhotoIndex: 0,
                    tiktokPhotoMaxIndex: 0,
                },
            },
            'roomJoined',
        );
        expect(restoredCode.room.id).toBe(roomId);
        const reused = await tv.request(
            { type: 'reJoinRoom', roomId, resume: ownerResume },
            'errorWithCode',
        );
        expect(reused.code).toBe(ErrorCode.RESUME_DENIED);
        const guest = await tv.request({ type: 'joinRoom', roomId }, 'roomJoined');
        expect(guest.room.participants[guest.yourParticipantId!]?.role).toBe('member');
        const guestProof = { participantId: guest.yourParticipantId!, token: guest.resumeToken! };
        tv.ws.close();
        for (let attempt = 0; attempt < 200 && wsConnections.has(guest.yourId); attempt++) {
            await Bun.sleep(10);
        }
        const returningGuest = await open();
        const guestRestored = await returningGuest.request(
            { type: 'reJoinRoom', roomId, resume: guestProof },
            'roomJoined',
        );
        expect(guestRestored.yourId).not.toBe(guest.yourId);
        expect(guestRestored.yourParticipantId).toBe(guestProof.participantId);
        expect(guestRestored.room.participants[guestProof.participantId]?.role).toBe('member');
        await returningGuest.request({ type: 'leaveRoom' }, 'leftRoom');
        const afterLeave = await open();
        const guestDenied = await afterLeave.request(
            {
                type: 'reJoinRoom',
                roomId,
                resume: guestProof,
            },
            'errorWithCode',
        );
        expect(guestDenied.code).toBe(ErrorCode.RESUME_DENIED);
    } finally {
        for (const socket of sockets) socket.close();
        await app.stop(true);
        await redis.quit();
    }
}, 20_000);
