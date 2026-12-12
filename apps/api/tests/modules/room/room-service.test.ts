import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ElysiaWS } from 'elysia/ws';
import { ErrorCode, isValidRoomId, observePlayback, RoomError, type ServerMessage } from '@vkara/room';
import type { ClientMessage } from '@vkara/validators/ws/client-message';
import type { StoredRoom } from '@/modules/room/guest-resume';
import { requireRoom, type mutateRoom } from '@/utils/room-store';
import { createRoomService } from '@/modules/room/room-service';
import type { YouTubeVideo } from '@vkara/youtube';
import { bindRoomPublisher } from '@/modules/room/room-broadcast';
import { createTestRoom } from '../../../../../packages/room/tests/fixtures/room';
import { joinTokenKey } from '@/modules/url-commands/join-token';
import {
    assertWsMintBudget,
    assertWsResumeBudget,
    RateLimitedError,
} from '@/modules/url-commands/http-guardrails';
import {
    checkEmbeddable,
    filterYouTubeVideosByEmbeddability,
} from '@/modules/youtube/resolve-embed-playability';
import {
    touchHttpAgentLastSeen,
    upsertHttpAgentParticipant,
} from '@/modules/room/upsert-http-agent';

const rooms = new Map<string, StoredRoom>();
const LONG_OFFLINE_MS = 30 * 24 * 60 * 60 * 1000;
const bindings = new Map<string, { roomId: string; deviceId?: string }>();
const publish = vi.fn();
const tokens = new Map<string, string>();
const playlist = vi.fn();
vi.mock('@/redis', () => ({
    redis: {
        hgetall: (key: string) => bindings.get(key.slice(7)) ?? {},
        exists: (key: string) => rooms.has(key.slice(5)),
        set: (key: string, value: string) => tokens.set(key, value),
    },
}));
vi.mock('@/utils/room-store', async (original) => ({
    ...(await original<typeof import('@/utils/room-store')>()),
    requireRoom: vi.fn(async (id: string) => {
        if (!isValidRoomId(id)) throw new RoomError(ErrorCode.INVALID_MESSAGE);
        const room = rooms.get(id);
        if (!room) throw new RoomError(ErrorCode.ROOM_NOT_FOUND);
        return structuredClone(room);
    }),
    mutateRoom: (async (id, change, options) => {
        const room = structuredClone(rooms.get(id) ?? options?.initialRoom);
        if (!room)
            throw new RoomError(
                options?.isRejoin ? ErrorCode.REJOIN_ROOM_NOT_FOUND : ErrorCode.ROOM_NOT_FOUND,
            );
        if (change(room, options?.inviteKey ? tokens.get(options.inviteKey) : undefined) === false) return room;
        if (options?.inviteKey) tokens.delete(options.inviteKey);
        if (options?.remove) rooms.delete(id);
        else rooms.set(id, room);
        for (const socket of options?.unbind?.(room) ?? []) bindings.delete(socket);
        if (options?.bind)
            bindings.set(options.bind.socketId, {
                roomId: id,
                deviceId: options.bind.participantId,
            });
        return room;
    }) satisfies typeof mutateRoom,
}));
vi.mock('@/modules/youtube/fetch-playlist-details-cached', () => ({
    resolvePlaylistDetails: (...args: unknown[]) => playlist(...args),
}));
vi.mock('@/modules/youtube/resolve-embed-playability', () => ({
    checkEmbeddable: vi.fn(async () => true),
    filterYouTubeVideosByEmbeddability: vi.fn(async (_: unknown, videos: unknown[]) => videos),
}));
vi.mock('@/modules/url-commands/http-guardrails', async (original) => ({
    ...(await original<typeof import('@/modules/url-commands/http-guardrails')>()),
    assertWsResumeBudget: vi.fn(),
    assertWsMintBudget: vi.fn(),
}));
vi.mock('@/utils/logger', () => ({
    roomLogger: { info: vi.fn(), debug: vi.fn() },
    createContextLogger: () => ({ error: vi.fn() }),
}));

const sockets = new Map<string, ElysiaWS>();
const send = vi.fn<(ws: ElysiaWS, message: ServerMessage) => void>();
const service = createRoomService({ wsConnections: sockets, sendToClient: send });
type Payload<T> = T extends ClientMessage ? Omit<T, 'timestamp' | 'id'> : never;
function client(id: string, remoteAddress?: string) {
    const ws = {
        id,
        remoteAddress,
        subscribe: vi.fn(),
        unsubscribe: vi.fn(),
    } as unknown as ElysiaWS;
    sockets.set(id, ws);
    return {
        ws,
        act: (message: Payload<ClientMessage>) =>
            service.handleMessage(ws, { ...message, id: 'request', timestamp: 1 }),
    };
}
function resumeFor(ws: ElysiaWS) {
    const joined = send.mock.calls.find(
        ([target, m]) => target === ws && m.type === 'roomJoined',
    )?.[1];
    if (joined?.type !== 'roomJoined' || !joined.yourParticipantId || !joined.resumeToken)
        throw Error('missing resume credentials');
    return { participantId: joined.yourParticipantId, token: joined.resumeToken };
}
async function setup(tv = false) {
    const host = client('host');
    await host.act({ type: 'createRoom', password: ' pass ', isTvClient: tv });
    const joined = send.mock.calls.find(([, m]) => m.type === 'roomJoined')?.[1];
    if (joined?.type !== 'roomJoined') throw Error('missing roomJoined');
    const id = joined.room.id;
    const room = () => rooms.get(id)!;
    const member = client('member');
    const join = () => member.act({ type: 'joinRoom', roomId: id, password: 'pass' });
    return { host, member, id, room, join };
}

function expectHostAdmission(room: StoredRoom, participantId: string, ws: ElysiaWS) {
    expect(room.participants[participantId]?.role).toBe('host');
    expect(send).toHaveBeenCalledWith(ws, { type: 'youAreHost' });
    expect(publish).toHaveBeenCalledWith(room.id, {
        type: 'roomUpdate',
        room: expect.objectContaining({
            participants: expect.objectContaining({
                [participantId]: expect.objectContaining({ role: 'host' }),
            }),
        }),
    });
}

function hostIds(room: StoredRoom) {
    return Object.values(room.participants)
        .filter((p) => p.role === 'host')
        .map((p) => p.deviceId);
}

beforeEach(() => {
    rooms.clear();
    bindings.clear();
    sockets.clear();
    tokens.clear();
    vi.clearAllMocks();
    bindRoomPublisher((id, payload) => publish(id, JSON.parse(payload)));
});

it('locks admission, grants and revokes co-host control, then removes the participant', async () => {
    const { host, member, room, id, join } = await setup();
    await expect(member.act({ type: 'joinRoom', roomId: id })).rejects.toMatchObject({
        code: ErrorCode.INCORRECT_PASSWORD,
    });
    await host.act({ type: 'lockRoom' });
    await expect(join()).rejects.toMatchObject({ code: ErrorCode.ROOM_LOCKED });
    await host.act({ type: 'unlockRoom' });
    await join();
    const targetDeviceId = resumeFor(member.ws).participantId;
    await expect(member.act({ type: 'closeRoom' })).rejects.toMatchObject({
        code: ErrorCode.NOT_HOST,
    });
    await host.act({ type: 'promoteParticipant', targetDeviceId });
    expect(send).toHaveBeenCalledWith(member.ws, { type: 'youAreHost' });
    await member.act({ type: 'lockRoom' });
    expect(room().locked).toBe(true);
    await host.act({ type: 'demoteParticipant', targetDeviceId });
    await expect(member.act({ type: 'unlockRoom' })).rejects.toMatchObject({
        code: ErrorCode.NOT_HOST,
    });
    await host.act({ type: 'kickParticipant', targetDeviceId });
    expect(send).toHaveBeenCalledWith(
        member.ws,
        expect.objectContaining({ type: 'kicked', participantId: targetDeviceId }),
    );
    expect(room().participants[targetDeviceId]).toBeUndefined();
    expect(bindings.has('member')).toBe(false);
    await host.act({ type: 'closeRoom' });
    expect(rooms.has(id)).toBe(false);
    expect(send).toHaveBeenCalledWith(
        host.ws,
        expect.objectContaining({ type: 'roomClosed', roomId: id }),
    );
});

describe('seats persist until explicit leave', () => {
    it('denies the TV resume token after the TV explicitly leaves', async () => {
        const { host, member, id, room, join } = await setup(true);
        const resume = resumeFor(host.ws);
        await join();
        await host.act({ type: 'leaveRoom' });

        await expect(
            client('replacement').act({ type: 'reJoinRoom', roomId: id, resume, isTvClient: true }),
        ).rejects.toMatchObject({ code: ErrorCode.RESUME_DENIED });
        expect(rooms.has(id)).toBe(true);
        expect(room().clients).toContain(member.ws.id);
        expect(room().participants[resumeFor(member.ws).participantId]).toBeDefined();
        expect(room().participants[resume.participantId]).toBeUndefined();
        expect(room().guestSession?.seats[resume.participantId]).toBeUndefined();
    });

    it.each(['unlocked', 'locked'])(
        'resumes a phone host as host after a long offline period while the room is %s',
        async (state) => {
            const { member, id, room, join } = await setup(true);
            await join();
            const resume = resumeFor(member.ws);
            const second = client('second');
            await second.act({ type: 'joinRoom', roomId: id, password: 'pass' });
            const secondId = resumeFor(second.ws).participantId;
            if (state === 'locked') await member.act({ type: 'lockRoom' });
            expect(room().participants[resume.participantId]?.role).toBe('host');
            expect(room().participants[secondId]?.role).toBe('member');
            await service.leaveCurrentRoom(member.ws);
            sockets.delete(member.ws.id);

            const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + LONG_OFFLINE_MS);
            try {
                await client('replacement').act({ type: 'reJoinRoom', roomId: id, resume });
                expect(room().participants[secondId]?.role).toBe('member');
                expect(
                    hostIds(room()).filter((hostId) => !room().participants[hostId].isTvConnection),
                ).toEqual([resume.participantId]);
            } finally {
                clock.mockRestore();
            }
        },
    );

    it('resumes a member as member after a long offline period', async () => {
        const { host, member, id, room, join } = await setup();
        await join();
        const resume = resumeFor(member.ws);
        await service.leaveCurrentRoom(member.ws);
        sockets.delete(member.ws.id);

        const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + LONG_OFFLINE_MS);
        try {
            await client('replacement').act({ type: 'reJoinRoom', roomId: id, resume });
            expect(room().participants[resume.participantId]?.role).toBe('member');
            expect(hostIds(room())).toEqual([resumeFor(host.ws).participantId]);
        } finally {
            clock.mockRestore();
        }
    });

    it.each(['phone', 'TV'])(
        'keeps the room when the %s owner explicitly leaves while others are present',
        async (owner) => {
            const { host, member, id, room, join } = await setup(owner === 'TV');
            await join();
            const remaining = owner === 'phone' ? member : client('second');
            if (owner === 'TV') {
                await remaining.act({ type: 'joinRoom', roomId: id, password: 'pass' });
            }
            const { participantId } = resumeFor(remaining.ws);
            expect(room().participants[participantId]?.role).toBe('member');
            await host.act({ type: 'leaveRoom' });

            expect(rooms.has(id)).toBe(true);
            expect(room().clients).toContain(remaining.ws.id);
            expect(room().participants[participantId]?.connectionIds).toContain(remaining.ws.id);
            expect(room().emptySince).toBeUndefined();
        },
    );

    it('does not promote a joining phone while an offline phone host holds its seat', async () => {
        const { member: first, id, room, join } = await setup(true);
        await join();
        const firstId = resumeFor(first.ws).participantId;
        const third = client('third');
        await third.act({ type: 'joinRoom', roomId: id, password: 'pass' });
        const resume = resumeFor(third.ws);
        expect(room().participants[resume.participantId]?.role).toBe('member');
        for (const { ws } of [first, third]) {
            await service.leaveCurrentRoom(ws);
            sockets.delete(ws.id);
        }

        const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + LONG_OFFLINE_MS);
        try {
            const second = client('second');
            await second.act({ type: 'joinRoom', roomId: id, password: 'pass' });
            expect(room().participants[resumeFor(second.ws).participantId]?.role).toBe('member');
            expect(send).not.toHaveBeenCalledWith(second.ws, { type: 'youAreHost' });
            expect(room().participants[firstId]?.role).toBe('host');

            await client('third-replacement').act({ type: 'reJoinRoom', roomId: id, resume });
            expect(room().participants[resume.participantId]?.role).toBe('member');
        } finally {
            clock.mockRestore();
        }
    });
});

describe('TV createRoom one-shot bootstrap host', () => {
    it('gives the first phone host and the second phone member in a TV-created room', async () => {
        const { member, room, id, join } = await setup(true);
        send.mockClear();
        await join();
        const firstId = resumeFor(member.ws).participantId;
        expect(room().participants[firstId]?.role).toBe('host');
        expect(send).toHaveBeenCalledWith(member.ws, { type: 'youAreHost' });
        expect(room().guestSession?.tvBootstrapAvailable).toBe(false);

        const second = client('second');
        await second.act({ type: 'joinRoom', roomId: id, password: 'pass' });
        const secondId = resumeFor(second.ws).participantId;
        expect(room().participants[secondId]?.role).toBe('member');
        expect(send).not.toHaveBeenCalledWith(second.ws, { type: 'youAreHost' });
    });

    it('keeps a seated second phone as member while the bootstrap host is offline', async () => {
        const { member, room, id, join } = await setup(true);
        await join();
        const firstId = resumeFor(member.ws).participantId;
        const second = client('second');
        await second.act({ type: 'joinRoom', roomId: id, password: 'pass' });
        const secondId = resumeFor(second.ws).participantId;
        expect(room().participants[secondId]?.role).toBe('member');

        await service.leaveCurrentRoom(member.ws);
        expect(room().participants[firstId]?.connectionIds).toEqual([]);
        expect(room().participants[firstId]?.role).toBe('host');
        expect(room().guestSession?.seats[firstId]?.digest).toBeTypeOf('string');
        expect(room().participants[secondId]?.role).toBe('member');
    });

    it('does not bootstrap a phone that joins after the one-shot grant was consumed', async () => {
        const { room, id, join } = await setup(true);
        await join();
        const second = client('second');
        await second.act({ type: 'joinRoom', roomId: id, password: 'pass' });
        expect(room().guestSession?.tvBootstrapAvailable).toBe(false);

        const third = client('third');
        send.mockClear();
        await third.act({ type: 'joinRoom', roomId: id, password: 'pass' });
        const thirdId = resumeFor(third.ws).participantId;
        expect(room().participants[thirdId]?.role).toBe('member');
        expect(send).not.toHaveBeenCalledWith(third.ws, { type: 'youAreHost' });
    });

    it('does not change roles when the TV disconnects and later resumes', async () => {
        const { host, member, room, id, join } = await setup(true);
        await join();
        const firstId = resumeFor(member.ws).participantId;
        const second = client('second');
        await second.act({ type: 'joinRoom', roomId: id, password: 'pass' });
        const secondId = resumeFor(second.ws).participantId;
        const tvResume = resumeFor(host.ws);
        const rolesBefore = {
            tv: room().participants[tvResume.participantId]?.role,
            first: room().participants[firstId]?.role,
            second: room().participants[secondId]?.role,
        };
        await service.leaveCurrentRoom(host.ws);
        expect(room().participants[tvResume.participantId]?.role).toBe(rolesBefore.tv);
        expect(room().participants[firstId]?.role).toBe(rolesBefore.first);
        expect(room().participants[secondId]?.role).toBe(rolesBefore.second);
        const tvAgain = client('tv-again');
        await tvAgain.act({ type: 'reJoinRoom', roomId: id, resume: tvResume, isTvClient: true });
        expect(room().participants[tvResume.participantId]?.role).toBe(rolesBefore.tv);
        expect(room().participants[firstId]?.role).toBe(rolesBefore.first);
        expect(room().participants[secondId]?.role).toBe(rolesBefore.second);
    });

    it('promotes a resuming member when the TV is the only host', async () => {
        const { host, member, room, id, join } = await setup(true);
        await join();
        const firstId = resumeFor(member.ws).participantId;
        const second = client('second');
        await second.act({ type: 'joinRoom', roomId: id, password: 'pass' });
        const resume = resumeFor(second.ws);
        const tvId = resumeFor(host.ws).participantId;

        // Disconnect the second phone first so the bootstrap host has nobody to hand off to.
        await service.leaveCurrentRoom(second.ws);
        await member.act({ type: 'leaveRoom' });
        expect(room().participants[firstId]).toBeUndefined();
        expect(room().participants[resume.participantId]?.role).toBe('member');

        publish.mockClear();
        const replacement = client('second-again');
        await replacement.act({ type: 'reJoinRoom', roomId: id, resume });

        expectHostAdmission(room(), resume.participantId, replacement.ws);
        expect(room().participants[tvId]?.role).toBe('host');
        expect(
            Object.values(room().participants).filter((p) => p.role === 'host' && !p.isTvConnection),
        ).toHaveLength(1);
    });

    // CodeRabbit order: phone2 is not seated until after phone1 explicitly left, so base 022dab9
    // leaves phone2 a member with nobody to promote on TV leave.
    it('gives phone2 host on join after phone1 left (rule C), then TV explicit leave keeps control', async () => {
        const { host, member, room, id, join } = await setup(true);
        await join();
        const phone1Id = resumeFor(member.ws).participantId;
        expect(room().participants[phone1Id]?.role).toBe('host');

        await member.act({ type: 'leaveRoom' });
        expect(room().participants[phone1Id]).toBeUndefined();

        const phone2 = client('second');
        send.mockClear();
        await phone2.act({ type: 'joinRoom', roomId: id, password: 'pass' });
        const phone2Id = resumeFor(phone2.ws).participantId;
        expect(room().participants[phone2Id]?.role).toBe('host');
        expect(send).toHaveBeenCalledWith(phone2.ws, { type: 'youAreHost' });

        send.mockClear();
        await host.act({ type: 'leaveRoom' });
        expect(room().participants[phone2Id]?.role).toBe('host');
        expect(send).toHaveBeenCalledWith(phone2.ws, { type: 'youAreHost' });
        await phone2.act({ type: 'lockRoom' });
        expect(room().locked).toBe(true);
    });

    it('keeps phone2 host after phone1 explicit leave promoted via handOffRemoteHost and TV explicit leave', async () => {
        const { host, member, room, id, join } = await setup(true);
        await join();
        const phone2 = client('second');
        await phone2.act({ type: 'joinRoom', roomId: id, password: 'pass' });
        const phone2Id = resumeFor(phone2.ws).participantId;
        expect(room().participants[phone2Id]?.role).toBe('member');

        await member.act({ type: 'leaveRoom' });
        expect(room().participants[phone2Id]?.role).toBe('host');

        send.mockClear();
        await host.act({ type: 'leaveRoom' });
        expect(room().participants[phone2Id]?.role).toBe('host');
        expect(send).toHaveBeenCalledWith(phone2.ws, { type: 'youAreHost' });
        await phone2.act({ type: 'lockRoom' });
        expect(room().locked).toBe(true);
    });

    it('gives host to a phone that joins after the only remote host explicitly left while the TV stays connected', async () => {
        const { host, member, room, id, join } = await setup(true);
        await join();
        await member.act({ type: 'leaveRoom' });
        expect(room().guestSession?.tvBootstrapAvailable).toBe(false);
        expect(room().clients).toContain(host.ws.id);

        const late = client('late');
        send.mockClear();
        await late.act({ type: 'joinRoom', roomId: id, password: 'pass' });
        const lateId = resumeFor(late.ws).participantId;
        expect(room().participants[lateId]?.role).toBe('host');
        expect(send).toHaveBeenCalledWith(late.ws, { type: 'youAreHost' });
        expect(room().guestSession?.tvBootstrapAvailable).toBe(false);
    });

    it.each([
        { duration: 'brief', elapsed: 1_000 },
        { duration: 'long', elapsed: LONG_OFFLINE_MS },
    ])(
        'does not promote phone2 on TV leave when phone1 has stale connectionIds after a $duration outage',
        async ({ elapsed }) => {
            const { host, member, room, id, join } = await setup(true);
            await join();
            const phone1Id = resumeFor(member.ws).participantId;
            const phone2 = client('second');
            await phone2.act({ type: 'joinRoom', roomId: id, password: 'pass' });
            const phone2Id = resumeFor(phone2.ws).participantId;
            sockets.delete(member.ws.id);

            const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + elapsed);
            try {
                send.mockClear();
                await host.act({ type: 'leaveRoom' });
                expect(room().participants[phone1Id]?.role).toBe('host');
                expect(room().participants[phone2Id]?.role).toBe('member');
                expect(send).not.toHaveBeenCalledWith(phone2.ws, { type: 'youAreHost' });
            } finally {
                clock.mockRestore();
            }
        },
    );

    it('does not bootstrap a new phone while the prior remote host holds its offline seat', async () => {
        const { member, room, id, join } = await setup(true);
        await join();
        const firstId = resumeFor(member.ws).participantId;
        await service.leaveCurrentRoom(member.ws);
        expect(room().participants[firstId]?.role).toBe('host');
        expect(room().guestSession?.seats[firstId]?.digest).toBeTypeOf('string');

        const late = client('late');
        send.mockClear();
        await late.act({ type: 'joinRoom', roomId: id, password: 'pass' });
        const lateId = resumeFor(late.ws).participantId;
        expect(room().participants[lateId]?.role).toBe('member');
        expect(send).not.toHaveBeenCalledWith(late.ws, { type: 'youAreHost' });
        expect(room().guestSession?.tvBootstrapAvailable).toBe(false);
    });

    it('does not promote the second phone on TV leave while the bootstrap host holds its offline seat', async () => {
        const { host, member, room, id, join } = await setup(true);
        await join();
        const firstId = resumeFor(member.ws).participantId;
        const second = client('second');
        await second.act({ type: 'joinRoom', roomId: id, password: 'pass' });
        const secondId = resumeFor(second.ws).participantId;
        await service.leaveCurrentRoom(member.ws);
        expect(room().participants[firstId]?.role).toBe('host');
        expect(room().guestSession?.seats[firstId]?.digest).toBeTypeOf('string');
        await host.act({ type: 'leaveRoom' });
        expect(room().participants[secondId]?.role).toBe('member');
        expect(room().participants[firstId]?.role).toBe('host');
    });

    it('gives host to a phone that joins after the TV explicitly leaves with no phones seated', async () => {
        const { host, member, room, id, join } = await setup(true);
        await join();
        await member.act({ type: 'leaveRoom' });
        expect(room().guestSession?.tvBootstrapAvailable).toBe(false);
        await host.act({ type: 'leaveRoom' });
        const late = client('late');
        send.mockClear();
        await late.act({ type: 'joinRoom', roomId: id, password: 'pass' });
        const lateId = resumeFor(late.ws).participantId;
        expect(room().participants[lateId]?.role).toBe('host');
        expect(send).toHaveBeenCalledWith(late.ws, { type: 'youAreHost' });
        expect(room().guestSession?.tvBootstrapAvailable).toBe(false);
    });

    it('restores the bootstrap remote host on resume after a disconnect', async () => {
        const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
        try {
            const { member, id, room, join } = await setup(true);
            await join();
            const resume = resumeFor(member.ws);
            await service.leaveCurrentRoom(member.ws);
            clock.mockReturnValue(Date.now() + 1_000);
            const replacement = client('replacement');
            send.mockClear();
            await replacement.act({ type: 'reJoinRoom', roomId: id, resume });
            expect(room().participants[resume.participantId]?.role).toBe('host');
            expect(send).toHaveBeenCalledWith(replacement.ws, { type: 'youAreHost' });
        } finally {
            clock.mockRestore();
        }
    });

    it('bootstraps only one remote host across two sequential first joins', async () => {
        const host = client('tv');
        await host.act({ type: 'createRoom', password: 'party', isTvClient: true });
        const joined = send.mock.calls.find(([, m]) => m.type === 'roomJoined')?.[1];
        if (joined?.type !== 'roomJoined') throw Error('missing roomJoined');
        const id = joined.room.id;
        const room = () => rooms.get(id)!;

        const first = client('first');
        const second = client('second');
        await first.act({ type: 'joinRoom', roomId: id, password: 'party' });
        await second.act({ type: 'joinRoom', roomId: id, password: 'party' });
        const hosts = [first, second].filter(
            (remote) => room().participants[resumeFor(remote.ws).participantId]?.role === 'host',
        );
        expect(hosts).toHaveLength(1);
        expect(room().guestSession?.tvBootstrapAvailable).toBe(false);
    });
});

it('resumes a disconnected remote into a locked TV room, but not after explicit leave', async () => {
    const { host, member, room, id, join } = await setup(true);
    await join();
    const joined = send.mock.calls.find(
        ([ws, m]) => ws === member.ws && m.type === 'roomJoined',
    )?.[1];
    if (joined?.type !== 'roomJoined' || !joined.resumeToken || !joined.yourParticipantId)
        throw Error('missing credentials');
    const resume = { participantId: joined.yourParticipantId, token: joined.resumeToken };
    await member.act({ type: 'setDisplayName', displayName: '  Remote  ' });
    await member.act({ type: 'lockRoom' });
    await service.leaveCurrentRoom(member.ws);
    expect(room().participants[resume.participantId]).toMatchObject({
        displayName: 'Remote',
        connectionIds: [],
    });
    const next = client('replacement');
    await next.act({ type: 'reJoinRoom', roomId: id, resume });
    expect(room().participants[resume.participantId]?.connectionIds).toEqual(['replacement']);
    await next.act({ type: 'leaveRoom' });
    await expect(next.act({ type: 'reJoinRoom', roomId: id, resume })).rejects.toMatchObject({
        code: ErrorCode.RESUME_DENIED,
    });
    expect(room().clients).toEqual([host.ws.id]);
});

function song(id: string): YouTubeVideo {
    return {
        id,
        title: id,
        type: 'video',
        duration: 60,
        duration_formatted: '1:00',
        url: `https://www.youtube.com/watch?v=${id}`,
        uploadedAt: '',
        views: 0,
        channels: [],
        thumbnails: [],
    };
}

it('edits the upcoming queue without interrupting playback, and archives only finished songs', async () => {
    const { host, room } = await setup();
    await host.act({ type: 'addVideo', video: song('first') });
    await host.act({ type: 'addVideos', videos: ['second', 'third', 'fourth'].map(song) });
    await host.act({ type: 'addVideoAndMoveToTop', video: song('third') });
    expect(room().videoQueue.map((v) => v.id)).toEqual(['third', 'second', 'fourth']);
    await host.act({ type: 'moveToTop', videoId: 'fourth' });
    await host.act({ type: 'removeVideoFromQueue', videoId: 'second' });
    expect(room().videoQueue.map((v) => v.id)).toEqual(['fourth', 'third']);
    await host.act({ type: 'videoFinished' });
    expect(room().playingNow?.id).toBe('fourth');
    await host.act({ type: 'skipUnplayableVideo', videoId: 'first' });
    expect(room().playingNow?.id).toBe('fourth');
    await host.act({ type: 'skipUnplayableVideo', videoId: 'fourth' });
    expect(room().playingNow?.id).toBe('third');
    expect(room().historyQueue.map((v) => v.id)).toEqual(['first']);
    await host.act({ type: 'clearHistory' });
    expect(room().historyQueue).toEqual([]);
});

it('ignores late player updates for the previous video and replays from zero', async () => {
    const { host, room, id } = await setup();
    await host.act({ type: 'playNow', video: song('active') });
    await host.act({ type: 'pause', observation: observePlayback(room()) });
    expect(room().isPlaying).toBe(false);
    await host.act({ type: 'seek', time: 24, playbackEpoch: 1, commandId: `${crypto.randomUUID()}:1` });
    expect(publish).toHaveBeenLastCalledWith(id, {
        type: 'playbackSeeked',
        currentTime: 24,
        videoId: 'active',
        sender: host.ws.id,
        command: expect.objectContaining({ kind: 'seek', currentTime: 24, videoId: 'active' }),
    });
    await host.act({ type: 'syncPlaybackPosition', time: 45, force: true, videoId: 'old', observation: observePlayback(room()) });
    expect(room().currentTime).toBe(24);
    const tracks = [{ languageCode: 'en', displayName: 'English' }];
    await host.act({ type: 'syncCaptionTracks', videoId: 'active', tracks });
    await host.act({ type: 'syncCaptionTracks', videoId: 'old', tracks: [] });
    expect(room().captionTracks).toEqual(tracks);
    await host.act({ type: 'setCaptionsLanguage', languageCode: ' en ' });
    await host.act({ type: 'setCaptionsEnabled', enabled: true });
    await host.act({ type: 'setVolume', volume: 130 });
    await host.act({ type: 'setShowQRInPlayer', show: false });
    await host.act({ type: 'replay', playbackEpoch: 1 });
    expect(room()).toMatchObject({
        playingNow: { id: 'active' },
        currentTime: 0,
        isPlaying: true,
        captionsEnabled: true,
        captionsLanguage: 'en',
        showQRInPlayer: false,
        volume: 100,
    });
    expect(publish).toHaveBeenLastCalledWith(id, { type: 'replay', command: expect.objectContaining({ kind: 'replay', currentTime: 0 }) });
});

it('imports playable playlist entries, starts once and skips entries already in the room', async () => {
    const { host, room } = await setup();
    const load = () => host.act({ type: 'importPlaylist', playlistUrlOrId: 'list' });
    playlist.mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce({ videos: [] });
    await expect(load()).rejects.toMatchObject({ code: ErrorCode.INVALID_MESSAGE });
    await expect(load()).rejects.toMatchObject({ code: ErrorCode.VIDEO_NOT_FOUND });
    playlist
        .mockResolvedValueOnce({ videos: ['a', 'b'].map(song) })
        .mockResolvedValueOnce({ videos: ['a', 'b', 'c'].map(song) });
    await load();
    await load();
    expect(room().playingNow?.id).toBe('a');
    expect(room().videoQueue.map((v) => v.id)).toEqual(['b', 'c']);
    await host.act({ type: 'shuffleQueue' });
    expect(
        room()
            .videoQueue.map((v) => v.id)
            .sort(),
    ).toEqual(['b', 'c']);
    await host.act({ type: 'clearQueue' });
    expect(room().videoQueue).toEqual([]);
});

it('uses one host-issued invite for one agent without granting TV co-host privileges', async () => {
    const { host, member, id, room } = await setup(true);
    await host.act({ type: 'mintJoinToken' });
    const minted = send.mock.calls.at(-1)?.[1];
    if (minted?.type !== 'joinTokenMinted') throw Error('no invite');
    const admission = { type: 'joinRoom', roomId: id, joinToken: minted.joinToken } as const;
    await member.act(admission);
    expect(room().participants[resumeFor(member.ws).participantId]).toMatchObject({
        role: 'member',
        isAgent: true,
    });
    await expect(client('later').act(admission)).rejects.toMatchObject({
        code: ErrorCode.INCORRECT_PASSWORD,
    });
    await expect(member.act({ type: 'mintJoinToken' })).rejects.toMatchObject({
        code: ErrorCode.NOT_HOST,
    });
});

it('synchronizes photo navigation only for the current video and within its reported range', async () => {
    const { host, room, id } = await setup();
    const videoId = 'tiktok:gallery';
    await host.act({ type: 'playNow', video: song(videoId) });
    const sync = { type: 'syncTikTokPhotoIndex', videoId, index: 1, maxIndex: 4, observation: observePlayback(room()) } as const;
    await host.act(sync);
    expect(room()).toMatchObject({ tiktokPhotoIndex: 1, tiktokPhotoMaxIndex: 4 });
    publish.mockClear();
    await host.act(sync);
    await host.act({ ...sync, videoId: 'old', index: 2 });
    expect(publish).not.toHaveBeenCalled();
    await expect(
        host.act({ type: 'tiktokNavigatePhoto', videoId, index: 5 }),
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_MESSAGE });
    await host.act({ type: 'tiktokNavigatePhoto', videoId, index: 3 });
    expect(publish).toHaveBeenLastCalledWith(id, {
        type: 'tiktokPhotoIndexChanged',
        videoId,
        index: 3,
        maxIndex: 4,
    });
});

it('restores the TV at its preferred code without overwriting an occupied room', async () => {
    const restore = { ...createTestRoom(), playingNow: song('restored'), currentTime: 32 };
    const recovery = {
        type: 'createRoom',
        isTvClient: true,
        preferredRoomId: '4831',
        restore,
    } as const;
    await client('tv').act(recovery);
    await client('other').act(recovery);
    expect(rooms.get('4831')).toMatchObject({
        creatorId: 'tv',
        playingNow: { id: 'restored' },
        currentTime: 32,
    });
    expect(bindings.get('other')?.roomId).not.toBe('4831');
});

it('updates an HTTP agent label without manufacturing a connected remote', () => {
    const room = createTestRoom({ clients: ['tv'] });
    upsertHttpAgentParticipant(room, 'agent', '  ');
    expect(room.participants.agent).toMatchObject({
        displayName: 'Agent',
        role: 'member',
        connectionIds: [],
    });
    touchHttpAgentLastSeen(room, 'agent', 'a'.repeat(50));
    expect(room.participants.agent).toMatchObject({
        displayName: 'a'.repeat(40),
        isAgent: true,
        isTvConnection: false,
        connectionIds: [],
    });
    expect(room.clients).toEqual(['tv']);
});

it('acknowledges ping before admission and delivers chat only inside the room', async () => {
    const { member, id, join } = await setup();
    await member.act({ type: 'ping', requiresAck: true });
    expect(send.mock.calls.slice(-2).map(([, m]) => m)).toEqual([
        { type: 'ack', messageId: 'request' },
        { type: 'pong' },
    ]);
    const chat = { type: 'sendMessage', message: 'hello' } as const;
    await expect(member.act(chat)).rejects.toMatchObject({ code: ErrorCode.NOT_IN_ROOM });
    await join();
    await member.act(chat);
    expect(publish).toHaveBeenLastCalledWith(id, {
        type: 'message',
        sender: 'member',
        content: 'hello',
    });
});

it('ejects sibling tabs on leave and preserves an empty room for its owner', async () => {
    const { host, member, join, id, room } = await setup();
    await join();
    const joined = send.mock.calls.find(
        ([ws, m]) => ws === member.ws && m.type === 'roomJoined',
    )?.[1];
    if (joined?.type !== 'roomJoined' || !joined.yourParticipantId || !joined.resumeToken)
        throw Error('missing resume');
    const sibling = client('sibling');
    await sibling.act({
        type: 'reJoinRoom',
        roomId: id,
        resume: { participantId: joined.yourParticipantId, token: joined.resumeToken },
    });
    await member.act({ type: 'leaveRoom' });
    expect(send).toHaveBeenCalledWith(sibling.ws, {
        type: 'leftRoom',
        roomId: id,
        participantId: joined.yourParticipantId,
    });
    expect(await service.leaveCurrentRoom(sibling.ws)).toBeNull();
    await service.leaveCurrentRoom(host.ws);
    expect(room()).toMatchObject({ clients: [], emptySince: expect.any(Number) });
    expect(room().participants[room().hostDeviceId!]?.role).toBe('host');
});

it('preserves owner and member roles when a moderation request is invalid', async () => {
    const { host, member, room, join } = await setup(true);
    await join();
    const owner = room().hostDeviceId!;
    const before = structuredClone(room());
    for (const type of ['demoteParticipant', 'kickParticipant', 'promoteParticipant'] as const) {
        for (const targetDeviceId of [owner, 'absent', resumeFor(member.ws).participantId]) {
            await expect(member.act({ type, targetDeviceId })).rejects.toMatchObject({
                code: ErrorCode.INVALID_MESSAGE,
            });
        }
    }
    expect(room()).toEqual(before);
    await host.act({ type: 'claimHost' });
    expect(room().hostDeviceId).toBe(owner);
});

it('transfers a legacy primary slot to a live co-host when the primary is demoted', async () => {
    const { host, member, room, join } = await setup(true);
    await join();
    delete room().guestSession;
    const primary = room().hostDeviceId!;
    await member.act({ type: 'demoteParticipant', targetDeviceId: primary });
    expect(room().participants[primary]?.role).toBe('member');
    expect(room().hostDeviceId).toBe(bindings.get('member')!.deviceId);
    await expect(host.act({ type: 'lockRoom' })).rejects.toMatchObject({
        code: ErrorCode.NOT_HOST,
    });
});

it('starts a prioritized song and advances to the suggested song when autoplay is enabled', async () => {
    const { host, id, room } = await setup();
    await expect(host.act({ type: 'replay', playbackEpoch: 0 })).rejects.toMatchObject({
        code: ErrorCode.INVALID_MESSAGE,
    });
    await host.act({ type: 'addVideoAndMoveToTop', video: song('one') });
    await host.act({ type: 'addVideoAndMoveToTop', video: song('one') });
    expect(room().videoQueue).toEqual([]);
    await host.act({ type: 'setAutoPlayNext', enabled: true });
    await host.act({ type: 'setAutoPlayCandidate', video: song('two'), forVideoId: 'one' });
    await host.act({ type: 'play' });
    await host.act({ type: 'syncPlaybackPosition', videoId: 'one', time: 12, force: true, observation: observePlayback(room()) });
    expect(publish).toHaveBeenLastCalledWith(id, {
        type: 'currentTimeChanged',
        currentTime: 12,
        videoId: 'one',
        observation: { playbackEpoch: 1, revision: 0 },
    });
    await host.act({ type: 'nextVideo' });
    expect(room().playingNow?.id).toBe('two');
});

it('rejects missing, invalid and duplicate admissions without binding another seat', async () => {
    const { host, member, id, room, join } = await setup();
    const resume = resumeFor(host.ws);
    const missing = id === '4831' ? '4832' : '4831';
    await expect(member.act({ type: 'joinRoom', roomId: missing })).rejects.toMatchObject({
        code: ErrorCode.ROOM_NOT_FOUND,
    });
    for (const request of [
        { roomId: missing, resume },
        { roomId: 'invalid', resume },
        { roomId: id },
    ]) {
        await expect(member.act({ type: 'reJoinRoom', ...request })).rejects.toMatchObject({
            code: ErrorCode.RESUME_DENIED,
        });
    }
    expect(member.ws.subscribe).not.toHaveBeenCalled();
    expect(bindings.has(member.ws.id)).toBe(false);
    const before = structuredClone(room());
    for (const request of [
        { type: 'createRoom' },
        { type: 'joinRoom', roomId: id },
        { type: 'reJoinRoom', roomId: missing, resume },
    ] as const) {
        await expect(host.act(request)).rejects.toMatchObject({ code: ErrorCode.ALREADY_IN_ROOM });
    }
    expect(room()).toEqual(before);
    await join();
    expect(room().clients).toEqual([host.ws.id, member.ws.id]);
});

it('rejects an invalid invite without consuming a valid invite for another room', async () => {
    const { host, member, id, room } = await setup();
    const other = client('other-host');
    await other.act({ type: 'createRoom', password: 'other' });
    const otherId = bindings.get(other.ws.id)!.roomId;
    await host.act({ type: 'mintJoinToken' });
    const minted = send.mock.calls.at(-1)?.[1];
    if (minted?.type !== 'joinTokenMinted') throw Error('missing invite');
    const key = joinTokenKey(minted.joinToken);
    const value = tokens.get(key)!;
    const admission = { type: 'joinRoom', roomId: id, joinToken: minted.joinToken } as const;
    await expect(member.act({ ...admission, joinToken: 'invalid' })).rejects.toMatchObject({
        code: ErrorCode.INCORRECT_PASSWORD,
    });
    await expect(member.act({ ...admission, roomId: otherId })).rejects.toMatchObject({
        code: ErrorCode.INCORRECT_PASSWORD,
    });
    expect(tokens.get(key)).toBe(value);
    tokens.set(key, '{');
    await expect(member.act(admission)).rejects.toMatchObject({
        code: ErrorCode.INCORRECT_PASSWORD,
    });
    expect(room().clients).toEqual([host.ws.id]);
    expect(member.ws.subscribe).not.toHaveBeenCalled();
    tokens.set(key, value);
    await member.act(admission);
    expect(tokens.has(key)).toBe(false);
});

it.each([
    ['locked room', ErrorCode.ROOM_LOCKED],
    ['recreated room', ErrorCode.ROOM_NOT_FOUND],
    ['changed password', ErrorCode.INCORRECT_PASSWORD],
] as const)(
    'rejects admission when the write sees a %s instead of the snapshot',
    async (change, code) => {
        const { member, room, join } = await setup();
        vi.mocked(requireRoom).mockImplementationOnce(async () => {
            const snapshot = structuredClone(room());
            if (change === 'locked room') room().locked = true;
            else if (change === 'recreated room') room().guestSession!.instanceId = 'new-instance';
            else room().password = 'new-password';
            return snapshot;
        });
        await expect(join()).rejects.toMatchObject({ code });
        expect(bindings.has(member.ws.id)).toBe(false);
        expect(member.ws.subscribe).not.toHaveBeenCalled();
        expect(Object.keys(room().guestSession!.seats)).toEqual([room().hostDeviceId]);
    },
);

it('maps admission budget failures and leaves room state and credentials unchanged', async () => {
    const { host, id, room } = await setup();
    const resume = resumeFor(host.ws);
    const replacement = client('replacement', '192.0.2.1');
    const budgetError = new RateLimitedError();
    const unavailable = Error('budget unavailable');
    const before = structuredClone(room());
    send.mockClear();
    vi.mocked(assertWsResumeBudget)
        .mockRejectedValueOnce(budgetError)
        .mockRejectedValueOnce(unavailable);
    const rejoin = () => replacement.act({ type: 'reJoinRoom', roomId: id, resume });
    await expect(rejoin()).rejects.toMatchObject({ code: ErrorCode.RESUME_RATE_LIMITED });
    await expect(rejoin()).rejects.toBe(unavailable);
    expect(assertWsResumeBudget).toHaveBeenCalledWith(expect.anything(), '192.0.2.1');
    vi.mocked(assertWsMintBudget)
        .mockRejectedValueOnce(budgetError)
        .mockRejectedValueOnce(unavailable);
    await expect(host.act({ type: 'mintJoinToken' })).rejects.toMatchObject({
        code: ErrorCode.INVALID_MESSAGE,
        message: 'Too many join tokens',
    });
    await expect(host.act({ type: 'mintJoinToken' })).rejects.toBe(unavailable);
    expect(send).not.toHaveBeenCalled();
    expect(tokens.size).toBe(0);
    expect(room()).toEqual(before);
});

it('preserves TV host identity on reJoinRoom when the client sends isTvClient', async () => {
    const { host, id, room } = await setup(true);
    const resume = resumeFor(host.ws);
    sockets.delete(host.ws.id);
    const replacement = client('replacement');
    await replacement.act({ type: 'reJoinRoom', roomId: id, resume, isTvClient: true });
    expect(room().participants[resume.participantId]).toMatchObject({
        isTvConnection: true,
        role: 'host',
    });
    sockets.delete(replacement.ws.id);
    const again = client('again');
    await again.act({ type: 'reJoinRoom', roomId: id, resume, isTvClient: false });
    expect(room().participants[resume.participantId]).toMatchObject({
        isTvConnection: true,
        role: 'host',
    });
});

it('keeps the room owner as host when resuming after a long offline period', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
        const { host, id, room } = await setup();
        const resume = resumeFor(host.ws);
        sockets.delete(host.ws.id);
        clock.mockReturnValue(Date.now() + LONG_OFFLINE_MS);
        const replacement = client('replacement');
        await replacement.act({ type: 'reJoinRoom', roomId: id, resume });
        expect(room().hostDeviceId).toBe(resume.participantId);
        expect(room().participants[resume.participantId]?.role).toBe('host');
        expect(replacement.ws.subscribe).toHaveBeenCalled();
    } finally {
        clock.mockRestore();
    }
});

it.each(['recorded disconnect', 'unrecorded disconnect'] as const)(
    'resumes an offline member after a long %s',
    async (disconnect) => {
        const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
        try {
            const { member, id, room, join } = await setup();
            await join();
            const resume = resumeFor(member.ws);
            if (disconnect === 'recorded disconnect') await service.leaveCurrentRoom(member.ws);
            sockets.delete(member.ws.id);
            clock.mockReturnValue(Date.now() + LONG_OFFLINE_MS);
            const replacement = client('replacement');
            await replacement.act({ type: 'reJoinRoom', roomId: id, resume });
            expect(room().participants[resume.participantId]).toMatchObject({
                role: 'member',
                connectionIds: [replacement.ws.id],
            });
            expect(room().clients).not.toContain(member.ws.id);
        } finally {
            clock.mockRestore();
        }
    },
);

it('resumes only the matching seat, drops stale sockets and preserves live siblings', async () => {
    const { host, member, id, room, join } = await setup();
    await join();
    const resume = resumeFor(member.ws);
    const rejoin = { type: 'reJoinRoom', roomId: id, resume } as const;
    const sibling = client('sibling');
    await sibling.act(rejoin);
    sockets.delete(member.ws.id);
    const replacement = client('replacement');
    const before = structuredClone(room());
    await expect(
        replacement.act({ ...rejoin, resume: { ...resume, token: resumeFor(host.ws).token } }),
    ).rejects.toMatchObject({
        code: ErrorCode.RESUME_DENIED,
    });
    expect(room()).toEqual(before);
    await replacement.act({
        ...rejoin,
        displayName: 'Ignored on resume',
        isTvClient: true,
        isAgent: true,
    });
    await replacement.act(rejoin);
    expect(room().clients).toEqual([host.ws.id, sibling.ws.id, replacement.ws.id]);
    expect(room().participants[resume.participantId]).toMatchObject({
        displayName: 'Remote #2',
        isTvConnection: false,
        isAgent: false,
        connectionIds: [sibling.ws.id, replacement.ws.id],
    });
    expect(send).toHaveBeenCalledWith(
        replacement.ws,
        expect.objectContaining({
            type: 'roomJoined',
            yourParticipantId: resume.participantId,
            resumeToken: undefined,
        }),
    );
    publish.mockClear();
    expect(await service.leaveCurrentRoom(member.ws)).toBe(id);
    expect(bindings.has(member.ws.id)).toBe(false);
    expect(room().clients).toContain(replacement.ws.id);
    expect(publish).toHaveBeenCalledWith(id, expect.objectContaining({ type: 'roomUpdate' }));
});

it('does not promote others when a member explicitly leaves while the remote host is offline', async () => {
    const { member, room, id, join } = await setup(true);
    await join();
    const phone1Id = resumeFor(member.ws).participantId;
    const phone2 = client('second');
    await phone2.act({ type: 'joinRoom', roomId: id, password: 'pass' });
    const phone2Id = resumeFor(phone2.ws).participantId;
    const phone3 = client('third');
    await phone3.act({ type: 'joinRoom', roomId: id, password: 'pass' });
    const phone3Id = resumeFor(phone3.ws).participantId;
    room().participants[phone1Id]!.connectionIds = ['stale'];
    sockets.delete(member.ws.id);

    await phone2.act({ type: 'leaveRoom' });
    expect(room().participants[phone1Id]?.role).toBe('host');
    expect(room().participants[phone3Id]?.role).toBe('member');
    expect(room().participants[phone2Id]).toBeUndefined();
});

it('does not promote on a phone owner Leave while another phone host is offline, and that host resumes as host', async () => {
    const { host, member, room, id, join } = await setup();
    await join();
    const resume = resumeFor(member.ws);
    const coHostId = resume.participantId;
    await host.act({ type: 'promoteParticipant', targetDeviceId: coHostId });
    const second = client('second');
    await second.act({ type: 'joinRoom', roomId: id, password: 'pass' });
    const secondId = resumeFor(second.ws).participantId;

    await service.leaveCurrentRoom(member.ws);
    sockets.delete(member.ws.id);
    expect(room().participants[coHostId]?.role).toBe('host');
    expect(room().guestSession?.seats[coHostId]?.digest).toBeTypeOf('string');

    await host.act({ type: 'leaveRoom' });
    expect(room().participants[secondId]?.role).toBe('member');
    expect(hostIds(room())).toEqual([coHostId]);
    expect(room().guestSession?.seats[coHostId]?.digest).toBeTypeOf('string');

    await client('a-again').act({ type: 'reJoinRoom', roomId: id, resume });
    expect(room().participants[coHostId]?.role).toBe('host');
    expect(hostIds(room())).toEqual([coHostId]);
});

it('still promotes the oldest live phone on a phone owner Leave when no other host seat exists', async () => {
    const { host, member, room, id, join } = await setup();
    await join();
    const offlineId = resumeFor(member.ws).participantId;
    const second = client('second');
    await second.act({ type: 'joinRoom', roomId: id, password: 'pass' });
    const secondId = resumeFor(second.ws).participantId;

    await service.leaveCurrentRoom(member.ws);
    sockets.delete(member.ws.id);
    room().participants[offlineId]!.joinedAt = 1;
    room().participants[secondId]!.joinedAt = 2;

    await host.act({ type: 'leaveRoom' });
    expect(room().participants[secondId]?.role).toBe('host');
    expect(hostIds(room())).toEqual([secondId]);
    expect(room().participants[offlineId]?.role).toBe('member');
});

it('revokes the phone owner seat on explicit leave and promotes the oldest live human', async () => {
    const { host, member, id, room, join } = await setup();
    await join();
    const owner = resumeFor(host.ws);
    const oldest = resumeFor(member.ws).participantId;
    const later = client('later');
    await later.act({ type: 'joinRoom', roomId: id, password: 'pass' });
    const newer = resumeFor(later.ws).participantId;
    room().participants[oldest]!.joinedAt = 1;
    room().participants[newer]!.joinedAt = 2;
    await client('agent').act({ type: 'joinRoom', roomId: id, password: 'pass', isAgent: true });
    send.mockClear();
    await host.act({ type: 'leaveRoom' });
    expect(room().participants[owner.participantId]).toBeUndefined();
    expect(room().guestSession!.seats[owner.participantId]).toBeUndefined();
    expect(room().hostDeviceId).toBe(oldest);
    expect(room().participants[oldest]?.role).toBe('host');
    expect(room().participants[newer]?.role).toBe('member');
    expect(send).toHaveBeenCalledWith(member.ws, { type: 'youAreHost' });
    await member.act({ type: 'lockRoom' });
    await expect(host.act({ type: 'reJoinRoom', roomId: id, resume: owner })).rejects.toMatchObject(
        { code: ErrorCode.RESUME_DENIED },
    );
    await member.act({ type: 'unlockRoom' });
    const ownerAgain = client('owner-again');
    await ownerAgain.act({ type: 'joinRoom', roomId: id, password: 'pass' });
    const ownerAgainId = resumeFor(ownerAgain.ws).participantId;
    expect(room().participants[ownerAgainId]?.role).toBe('member');
    expect(room().participants[oldest]?.role).toBe('host');
    expect(room().locked).toBe(false);
});

it('gives host to a join after the phone owner explicitly left alone', async () => {
    const { host, room, id } = await setup();
    const ownerResume = resumeFor(host.ws);
    await host.act({ type: 'leaveRoom' });
    expect(room().participants[ownerResume.participantId]).toBeUndefined();

    const late = client('late');
    send.mockClear();
    await late.act({ type: 'joinRoom', roomId: id, password: 'pass' });
    const lateId = resumeFor(late.ws).participantId;
    expect(room().participants[lateId]?.role).toBe('host');
    expect(send).toHaveBeenCalledWith(late.ws, { type: 'youAreHost' });
});

it('promotes a live phone on owner explicit leave and revokes the owner seat (regression guard)', async () => {
    const { host, member, room, id, join } = await setup();
    await join();
    const owner = resumeFor(host.ws);
    const memberId = resumeFor(member.ws).participantId;
    send.mockClear();
    await host.act({ type: 'leaveRoom' });
    expect(room().participants[owner.participantId]).toBeUndefined();
    expect(room().guestSession!.seats[owner.participantId]).toBeUndefined();
    expect(room().participants[memberId]?.role).toBe('host');
    expect(room().hostDeviceId).toBe(memberId);
    expect(send).toHaveBeenCalledWith(member.ws, { type: 'youAreHost' });
    await expect(host.act({ type: 'reJoinRoom', roomId: id, resume: owner })).rejects.toMatchObject(
        { code: ErrorCode.RESUME_DENIED },
    );
});

it('does not move hostDeviceId to an offline member with stale connectionIds when the phone owner explicitly leaves', async () => {
    const { host, member, room, id, join } = await setup();
    await join();
    const ownerResume = resumeFor(host.ws);
    const offlineId = resumeFor(member.ws).participantId;
    room().participants[offlineId]!.connectionIds = ['dead-after-restart'];
    room().clients = room().clients.filter((cid) => cid !== member.ws.id);
    sockets.delete(member.ws.id);

    await host.act({ type: 'leaveRoom' });
    expect(room().participants[offlineId]?.role).toBe('member');
    expect(room().hostDeviceId).not.toBe(offlineId);
    expect(room().hostDeviceId).toBe('');

    const late = client('late');
    send.mockClear();
    await late.act({ type: 'joinRoom', roomId: id, password: 'pass' });
    const lateId = resumeFor(late.ws).participantId;
    expect(room().participants[lateId]?.role).toBe('host');
    expect(send).toHaveBeenCalledWith(late.ws, { type: 'youAreHost' });
    await expect(host.act({ type: 'reJoinRoom', roomId: id, resume: ownerResume })).rejects.toMatchObject(
        { code: ErrorCode.RESUME_DENIED },
    );
});

it('does not make the TV host when the phone owner explicitly leaves and the next phone joins', async () => {
    const { host, room, id } = await setup();
    const tv = client('tv-member');
    await tv.act({ type: 'joinRoom', roomId: id, password: 'pass', isTvClient: true });
    const tvId = resumeFor(tv.ws).participantId;
    expect(room().participants[tvId]?.role).toBe('member');

    await host.act({ type: 'leaveRoom' });
    expect(room().participants[tvId]?.role).toBe('member');
    expect(room().hostDeviceId).toBe('');

    const phone = client('next-phone');
    send.mockClear();
    await phone.act({ type: 'joinRoom', roomId: id, password: 'pass' });
    const phoneId = resumeFor(phone.ws).participantId;
    expect(room().participants[phoneId]?.role).toBe('host');
    expect(room().participants[tvId]?.role).toBe('member');
    expect(send).toHaveBeenCalledWith(phone.ws, { type: 'youAreHost' });
});

it('denies the owner resume credential after an explicit leave', async () => {
    const { host, id } = await setup();
    const resume = resumeFor(host.ws);
    await host.act({ type: 'leaveRoom' });
    await expect(host.act({ type: 'reJoinRoom', roomId: id, resume })).rejects.toMatchObject({
        code: ErrorCode.RESUME_DENIED,
    });
});

async function setupAfterOwnerLeaves(locked = false) {
    const { host, member, room, id, join } = await setup();
    await join();
    const resume = resumeFor(member.ws);
    if (locked) await host.act({ type: 'lockRoom' });
    await service.leaveCurrentRoom(member.ws);
    await host.act({ type: 'leaveRoom' });
    expect(room().locked).toBe(locked);
    expect(room().clients).toEqual([]);
    expect(hostIds(room())).toEqual([]);
    expect(room().participants[resume.participantId]?.role).toBe('member');
    publish.mockClear();
    return { room, id, resume };
}

it('lets the last seated member resume and unlock after the phone owner leaves', async () => {
    const { room, id, resume } = await setupAfterOwnerLeaves(true);
    const replacement = client('member-again');
    await replacement.act({ type: 'reJoinRoom', roomId: id, resume });

    expectHostAdmission(room(), resume.participantId, replacement.ws);
    expect(hostIds(room())).toEqual([resume.participantId]);
    await replacement.act({ type: 'unlockRoom' });
    expect(room().locked).toBe(false);
});

it.each(['join', 'resume'])(
    'grants host on %s after the owner leaves an unlocked room with only an offline member',
    async (admission) => {
        const { room, id, resume } = await setupAfterOwnerLeaves();
        const phone = client('arriving-phone');
        if (admission === 'join') {
            await phone.act({ type: 'joinRoom', roomId: id, password: 'pass' });
        } else {
            await phone.act({ type: 'reJoinRoom', roomId: id, resume });
        }
        const participantId =
            admission === 'join' ? resumeFor(phone.ws).participantId : resume.participantId;
        expectHostAdmission(room(), participantId, phone.ws);
        expect(hostIds(room())).toEqual([participantId]);
        expect(room().locked).toBe(false);
    },
);

it.each(['earlier', 'later'] as const)(
    'makes the %s-joined member the only host when that member resumes first',
    async (winner) => {
        const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
        try {
            const { host, member, room, id, join } = await setup();
            await join();
            clock.mockReturnValue(1_000_001);
            const later = client('later');
            await later.act({ type: 'joinRoom', roomId: id, password: 'pass' });
            const earlierResume = resumeFor(member.ws);
            const laterResume = resumeFor(later.ws);
            expect(room().participants[earlierResume.participantId]?.joinedAt).toBeLessThan(
                room().participants[laterResume.participantId].joinedAt,
            );

            await service.leaveCurrentRoom(member.ws);
            await service.leaveCurrentRoom(later.ws);
            await host.act({ type: 'leaveRoom' });
            expect(hostIds(room())).toEqual([]);

            const [first, second] =
                winner === 'earlier' ? [earlierResume, laterResume] : [laterResume, earlierResume];
            const firstAgain = client('first-again');
            await firstAgain.act({ type: 'reJoinRoom', roomId: id, resume: first });
            expect(hostIds(room())).toEqual([first.participantId]);
            expect(send).toHaveBeenCalledWith(firstAgain.ws, { type: 'youAreHost' });

            const secondAgain = client('second-again');
            await secondAgain.act({ type: 'reJoinRoom', roomId: id, resume: second });
            expect(room().participants[second.participantId]?.role).toBe('member');
            expect(send).not.toHaveBeenCalledWith(secondAgain.ws, { type: 'youAreHost' });
            expect(hostIds(room())).toEqual([first.participantId]);
        } finally {
            clock.mockRestore();
        }
    },
);

it('preserves member and host roles when each phone resumes', async () => {
    const { host, member, room, id, join } = await setup(false);
    await join();
    const memberResume = resumeFor(member.ws);
    const hostResume = resumeFor(host.ws);

    await service.leaveCurrentRoom(member.ws);
    const memberAgain = client('member-again');
    await memberAgain.act({ type: 'reJoinRoom', roomId: id, resume: memberResume });
    expect(room().participants[memberResume.participantId]?.role).toBe('member');
    expect(hostIds(room())).toEqual([hostResume.participantId]);
    expect(send).not.toHaveBeenCalledWith(memberAgain.ws, { type: 'youAreHost' });

    await service.leaveCurrentRoom(host.ws);
    const hostAgain = client('host-again');
    await hostAgain.act({ type: 'reJoinRoom', roomId: id, resume: hostResume });
    expect(room().participants[hostResume.participantId]?.role).toBe('host');
    expect(room().participants[memberResume.participantId]?.role).toBe('member');
    expect(hostIds(room())).toEqual([hostResume.participantId]);
    expect(send).toHaveBeenCalledWith(hostAgain.ws, { type: 'youAreHost' });
});

it('keeps a resuming phone as member while an offline phone host holds its seat', async () => {
    const { host, member, room, id, join } = await setup();
    await join();
    const resume = resumeFor(member.ws);
    const coHost = client('co-host');
    await coHost.act({ type: 'joinRoom', roomId: id, password: 'pass' });
    const coHostId = resumeFor(coHost.ws).participantId;
    await host.act({ type: 'promoteParticipant', targetDeviceId: coHostId });
    await service.leaveCurrentRoom(coHost.ws);
    await service.leaveCurrentRoom(member.ws);
    await host.act({ type: 'leaveRoom' });
    expect(room().clients).toEqual([]);
    expect(room().guestSession?.seats[coHostId]?.digest).toBeTypeOf('string');

    const memberAgain = client('member-again');
    await memberAgain.act({ type: 'reJoinRoom', roomId: id, resume });
    expect(room().participants[resume.participantId]?.role).toBe('member');
    expect(send).not.toHaveBeenCalledWith(memberAgain.ws, { type: 'youAreHost' });
    expect(hostIds(room())).toEqual([coHostId]);
});

it('keeps the phone owner on disconnect and does not promote a join while the owner is away', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
        const { host, room, id, join } = await setup();
        await join();
        const ownerResume = resumeFor(host.ws);
        const ownerId = ownerResume.participantId;

        await service.leaveCurrentRoom(host.ws);
        clock.mockReturnValue(Date.now() + LONG_OFFLINE_MS);

        const late = client('late');
        send.mockClear();
        await late.act({ type: 'joinRoom', roomId: id, password: 'pass' });
        const lateId = resumeFor(late.ws).participantId;
        expect(room().participants[lateId]?.role).toBe('member');
        expect(send).not.toHaveBeenCalledWith(late.ws, { type: 'youAreHost' });

        send.mockClear();
        await host.act({ type: 'reJoinRoom', roomId: id, resume: ownerResume });
        expect(room().participants[ownerId]?.role).toBe('host');
        expect(room().participants[lateId]?.role).toBe('member');
        expect(
            Object.values(room().participants).filter((participant) => participant.role === 'host'),
        ).toHaveLength(1);
    } finally {
        clock.mockRestore();
    }
});

it('marks a room empty on explicit phone owner leave and clears the marker on a fresh join', async () => {
    const { host, id, room } = await setup();
    const resume = resumeFor(host.ws);
    await host.act({ type: 'leaveRoom' });
    expect(room()).toMatchObject({ clients: [], emptySince: expect.any(Number) });
    expect(room().guestSession!.seats[resume.participantId]).toBeUndefined();
    const again = client('owner-again');
    await again.act({ type: 'joinRoom', roomId: id, password: 'pass' });
    expect(room().emptySince).toBeUndefined();
    expect(room().clients).toEqual([again.ws.id]);
});

it('persists restored player state but starts with fresh membership and private credentials', async () => {
    const old = await setup(true);
    const resume = resumeFor(old.host.ws);
    const restored = client('restored');
    const restore = {
        ...old.room(),
        playingNow: song('restored'),
        videoQueue: [song('next')],
        historyQueue: [song('old')],
        isPlaying: true,
        currentTime: 50,
        volume: 72,
        captionsEnabled: true,
        captionsLanguage: 'vi',
        showQRInPlayer: false,
    };
    await restored.act({
        type: 'createRoom',
        preferredRoomId: 'invalid',
        isTvClient: true,
        displayName: '   ',
        restore,
    });
    const id = bindings.get(restored.ws.id)!.roomId;
    const owner = resumeFor(restored.ws);
    expect(isValidRoomId(id)).toBe(true);
    expect(id).not.toBe(old.id);
    expect(rooms.get(id)).toMatchObject({
        clients: [restored.ws.id],
        hostDeviceId: owner.participantId,
        locked: false,
        playingNow: { id: 'restored' },
        videoQueue: [{ id: 'next' }],
        historyQueue: [],
        isPlaying: true,
        currentTime: 50,
        volume: 72,
        captionsEnabled: true,
        captionsLanguage: 'vi',
        showQRInPlayer: false,
        participants: { [owner.participantId]: { displayName: 'TV', role: 'host' } },
    });
    const joined = send.mock.calls.find(
        ([ws, m]) => ws === restored.ws && m.type === 'roomJoined',
    )?.[1];
    if (joined?.type !== 'roomJoined') throw Error('missing restored room');
    expect(joined.room).not.toHaveProperty('guestSession');
    expect(joined.room).not.toHaveProperty('password');
    expect(Object.keys(rooms.get(id)!.guestSession!.seats)).toEqual([owner.participantId]);
    await expect(old.member.act({ type: 'reJoinRoom', roomId: id, resume })).rejects.toMatchObject({
        code: ErrorCode.RESUME_DENIED,
    });
    await old.member.act({ type: 'joinRoom', roomId: id, displayName: `  ${'a'.repeat(50)}  ` });
    expect(rooms.get(id)?.participants[resumeFor(old.member.ws).participantId]?.displayName).toBe(
        'a'.repeat(40),
    );
});

it('does not authorize a stale room binding or a socket missing from its participant seat', async () => {
    const { host, id, room } = await setup();
    const owner = resumeFor(host.ws).participantId;
    const chat = { type: 'sendMessage', message: 'hello' } as const;
    const stale = client('stale');
    bindings.set(stale.ws.id, { roomId: id, deviceId: owner });
    publish.mockClear();
    await expect(stale.act(chat)).rejects.toMatchObject({ code: ErrorCode.NOT_IN_ROOM });
    await expect(stale.act({ type: 'closeRoom' })).rejects.toMatchObject({
        code: ErrorCode.NOT_HOST,
    });
    room().clients.push(stale.ws.id);
    await expect(stale.act(chat)).rejects.toMatchObject({ code: ErrorCode.NOT_IN_ROOM });
    await expect(stale.act({ type: 'closeRoom' })).rejects.toMatchObject({
        code: ErrorCode.NOT_HOST,
    });
    expect(publish).not.toHaveBeenCalled();
    rooms.delete(id);
    await expect(host.act(chat)).rejects.toMatchObject({ code: ErrorCode.ROOM_NOT_FOUND });
    await expect(host.act({ type: 'closeRoom' })).rejects.toMatchObject({
        code: ErrorCode.ROOM_NOT_FOUND,
    });
    await expect(service.leaveCurrentRoom(host.ws)).rejects.toMatchObject({
        code: ErrorCode.ROOM_NOT_FOUND,
    });
});

it('allows a legacy client without a device ID to chat but not to act on a participant seat', async () => {
    const { id, room } = await setup();
    delete room().guestSession;
    const legacy = client('legacy');
    room().clients.push(legacy.ws.id);
    bindings.set(legacy.ws.id, { roomId: id });
    await legacy.act({ type: 'sendMessage', message: 'legacy chat' });
    expect(publish).toHaveBeenLastCalledWith(id, {
        type: 'message',
        sender: legacy.ws.id,
        content: 'legacy chat',
    });
    for (const message of [
        { type: 'lockRoom' },
        { type: 'unlockRoom' },
        { type: 'claimHost' },
        { type: 'promoteParticipant', targetDeviceId: 'other' },
        { type: 'demoteParticipant', targetDeviceId: 'other' },
        { type: 'kickParticipant', targetDeviceId: 'other' },
        { type: 'setDisplayName', displayName: 'Legacy' },
    ] as const) {
        await expect(legacy.act(message)).rejects.toMatchObject({ code: ErrorCode.NOT_IN_ROOM });
    }
    await expect(legacy.act({ type: 'mintJoinToken' })).rejects.toMatchObject({
        code: ErrorCode.INVALID_MESSAGE,
    });
    await expect(legacy.act({ type: 'closeRoom' })).rejects.toMatchObject({
        code: ErrorCode.NOT_HOST,
    });
    await service.leaveCurrentRoom(legacy.ws);
    room().clients.push(legacy.ws.id);
    bindings.set(legacy.ws.id, { roomId: id });
    await legacy.act({ type: 'leaveRoom' });
    expect(room().clients).not.toContain(legacy.ws.id);
    expect(bindings.has(legacy.ws.id)).toBe(false);
    await legacy.act({ type: 'leaveRoom' });
    expect(send).toHaveBeenLastCalledWith(legacy.ws, {
        type: 'leftRoom',
        roomId: undefined,
        requestId: 'request',
    });
});

it('enforces distinct moderation errors and cleans up an offline legacy primary on transfer', async () => {
    const { host, member, room, id, join } = await setup();
    await join();
    const owner = resumeFor(host.ws).participantId;
    const coHost = resumeFor(member.ws).participantId;
    await expect(member.act({ type: 'claimHost' })).rejects.toMatchObject({
        code: ErrorCode.NOT_HOST,
    });
    await expect(
        host.act({ type: 'promoteParticipant', targetDeviceId: owner }),
    ).rejects.toMatchObject({ message: 'Cannot promote yourself' });
    await expect(
        host.act({ type: 'demoteParticipant', targetDeviceId: coHost }),
    ).rejects.toMatchObject({ message: 'Participant is not a host' });
    await host.act({ type: 'promoteParticipant', targetDeviceId: coHost });
    await expect(
        member.act({ type: 'kickParticipant', targetDeviceId: owner }),
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_MESSAGE });
    delete room().guestSession;
    await member.act({ type: 'claimHost' });
    expect(room().hostDeviceId).toBe(owner);
    const legacyGuest = client('legacy-guest');
    await legacyGuest.act({ type: 'joinRoom', roomId: id, password: ' pass ' });
    expect(send).toHaveBeenCalledWith(
        legacyGuest.ws,
        expect.objectContaining({
            type: 'roomJoined',
            resumeToken: undefined,
        }),
    );
    const legacyGuestId = bindings.get(legacyGuest.ws.id)!.deviceId!;
    delete room().participants[legacyGuestId];
    await expect(
        legacyGuest.act({ type: 'setDisplayName', displayName: 'Gone' }),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_IN_ROOM });
    sockets.delete(host.ws.id);
    send.mockClear();
    await member.act({ type: 'kickParticipant', targetDeviceId: owner });
    expect(room().hostDeviceId).toBe(coHost);
    expect(room().participants[owner]).toBeUndefined();
    expect(bindings.has(host.ws.id)).toBe(false);
    expect(send).not.toHaveBeenCalledWith(host.ws, expect.anything());
    await member.act({ type: 'lockRoom' });
    expect(room().locked).toBe(true);
    sockets.delete(legacyGuest.ws.id);
    await member.act({ type: 'closeRoom' });
    expect(rooms.has(id)).toBe(false);
    expect(bindings.has(legacyGuest.ws.id)).toBe(false);
});

it('rejects malformed commands without persisting or broadcasting changes', async () => {
    const { host, room } = await setup();
    const before = structuredClone(room());
    publish.mockClear();
    send.mockClear();
    const malformed = [
        [{ type: 'kickParticipant', targetDeviceId: '' }, 'Invalid device ID'],
        [{ type: 'promoteParticipant', targetDeviceId: '' }, 'Invalid device ID'],
        [{ type: 'demoteParticipant', targetDeviceId: '' }, 'Invalid device ID'],
        [{ type: 'setDisplayName', displayName: '   ' }, 'Display name cannot be empty'],
        [{ type: 'setDisplayName' }, 'Invalid display name'],
        [{ type: 'addVideo' }, 'Missing video data'],
        [{ type: 'playNow' }, 'Missing video data'],
        [{ type: 'addVideoAndMoveToTop' }, 'Missing video data'],
        [{ type: 'setVolume', volume: 'loud' }, 'Invalid volume value'],
        [{ type: 'setShowQRInPlayer' }, 'Invalid showQRInPlayer value'],
        [{ type: 'setCaptionsEnabled' }, 'Invalid captionsEnabled value'],
        [{ type: 'setAutoPlayNext' }, 'Invalid autoPlayNext value'],
        [{ type: 'setCaptionsLanguage' }, 'Invalid captions language'],
        [{ type: 'setCaptionsLanguage', languageCode: ' ' }, 'Invalid captions language'],
        [{ type: 'syncCaptionTracks', videoId: 'song' }, 'Invalid caption tracks payload'],
        [{ type: 'seek' }, 'Invalid time value'],
        [{ type: 'tiktokNavigatePhoto', index: 1 }, 'Invalid photo navigation'],
        [{ type: 'syncTikTokPhotoIndex', index: 1, maxIndex: 1 }, 'Invalid photo index sync'],
        [{ type: 'syncPlaybackPosition', videoId: 'song' }, 'Invalid time value'],
        [{ type: 'syncPlaybackPosition', time: 1, videoId: '' }, 'Invalid video ID'],
        [{ type: 'skipUnplayableVideo', videoId: '' }, 'Invalid video ID'],
        [{ type: 'moveToTop', videoId: '' }, 'Invalid video ID'],
        [{ type: 'removeVideoFromQueue', videoId: '' }, 'Invalid video ID'],
        [{ type: 'importPlaylist', playlistUrlOrId: '' }, 'Invalid playlist URL or ID'],
        [{ type: 'unknown' }, 'Unknown message type: unknown'],
    ] as const;
    for (const [message, error] of malformed) {
        // Deliberately bypass the decoder to exercise the service's defensive checks.
        await expect(host.act(message as Payload<ClientMessage>)).rejects.toMatchObject({
            code: ErrorCode.INVALID_MESSAGE,
            message: error,
        });
    }
    expect(room()).toEqual(before);
    expect(publish).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
});

it('keeps the queue intact when a requested song or playable import is unavailable', async () => {
    const { host, room } = await setup();
    const before = structuredClone(room());
    publish.mockClear();
    await expect(host.act({ type: 'moveToTop', videoId: 'absent' })).rejects.toMatchObject({
        code: ErrorCode.VIDEO_NOT_FOUND,
    });
    vi.mocked(checkEmbeddable).mockResolvedValueOnce(false);
    await expect(
        host.act({ type: 'addVideoAndMoveToTop', video: song('blocked') }),
    ).rejects.toMatchObject({ code: ErrorCode.VIDEO_NOT_EMBEDDABLE });
    playlist.mockResolvedValueOnce({ videos: [song('blocked')] });
    vi.mocked(filterYouTubeVideosByEmbeddability).mockResolvedValueOnce([]);
    await expect(
        host.act({ type: 'importPlaylist', playlistUrlOrId: 'list' }),
    ).rejects.toMatchObject({ message: 'No embeddable videos found in this playlist.' });
    expect(room()).toEqual(before);
    expect(publish).not.toHaveBeenCalled();
});

it('persists accepted playback time without broadcasting redundant updates', async () => {
    const { host, room } = await setup();
    const commandId = `${crypto.randomUUID()}:1`;
    await expect(host.act({ type: 'seek', time: 0, playbackEpoch: 0, commandId }))
        .rejects.toMatchObject({ code: ErrorCode.INVALID_MESSAGE });
    await expect(
        host.act({ type: 'tiktokNavigatePhoto', videoId: 'missing', index: 1 }),
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_MESSAGE });
    await host.act({ type: 'playNow', video: song('current') });
    await host.act({ type: 'seek', time: 10, playbackEpoch: 1, commandId });
    publish.mockClear();
    await host.act({ type: 'syncPlaybackPosition', videoId: 'current', time: 11.1, observation: observePlayback(room()) });
    expect(room().currentTime).toBe(11);
    expect(publish).not.toHaveBeenCalled();
    await host.act({
        type: 'syncCaptionTracks',
        videoId: 'current',
        tracks: [{ languageCode: 'en', displayName: 'English', kind: 'asr' }],
    });
    expect(room().captionTracks).toEqual([
        { languageCode: 'en', displayName: 'English', kind: 'asr' },
    ]);
});
