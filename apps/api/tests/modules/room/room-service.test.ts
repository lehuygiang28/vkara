import { beforeEach, expect, it, vi } from 'vitest';
import type { ElysiaWS } from 'elysia/ws';
import { ErrorCode, RoomError, type ServerMessage } from '@vkara/room';
import type { ClientMessage } from '@vkara/validators/ws/client-message';
import type { StoredRoom } from '@/modules/room/guest-resume';
import type { mutateRoom } from '@/utils/room-store';
import { createRoomService } from '@/modules/room/room-service';
import type { YouTubeVideo } from '@vkara/youtube';
import { bindRoomPublisher } from '@/modules/room/room-broadcast';
import { createTestRoom } from '@vkara/room/test-fixtures';
import {
    touchHttpAgentLastSeen,
    upsertHttpAgentParticipant,
} from '@/modules/room/upsert-http-agent';

const rooms = new Map<string, StoredRoom>();
const bindings = new Map<string, { roomId: string; deviceId: string }>();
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
    requireRoom: (id: string) => structuredClone(rooms.get(id)),
    mutateRoom: ((id, change, options) => {
        const room = structuredClone(rooms.get(id) ?? options?.initialRoom);
        if (!room) throw new RoomError(ErrorCode.ROOM_NOT_FOUND);
        change(room, options?.inviteKey ? tokens.get(options.inviteKey) : undefined);
        if (options?.inviteKey) tokens.delete(options.inviteKey);
        if (options?.remove) rooms.delete(id);
        else rooms.set(id, room);
        for (const socket of options?.unbind?.(room) ?? []) bindings.delete(socket);
        if (options?.bind)
            bindings.set(options.bind.socketId, {
                roomId: id,
                deviceId: options.bind.participantId,
            });
        return Promise.resolve(room);
    }) satisfies typeof mutateRoom,
}));
vi.mock('@/modules/youtube/fetch-playlist-details-cached', () => ({
    resolvePlaylistDetails: (...args: unknown[]) => playlist(...args),
}));
vi.mock('@/modules/youtube/resolve-embed-playability', () => ({
    checkEmbeddable: async () => true,
    filterYouTubeVideosByEmbeddability: (_: unknown, videos: unknown[]) => videos,
}));
vi.mock('@/modules/url-commands/http-guardrails', () => ({
    assertWsResumeBudget: vi.fn(),
    assertWsMintBudget: vi.fn(),
    RateLimitedError: class extends Error {},
}));
vi.mock('@/utils/logger', () => ({
    roomLogger: { info: vi.fn(), debug: vi.fn() },
    createContextLogger: () => ({ error: vi.fn() }),
}));

const sockets = new Map<string, ElysiaWS>();
const send = vi.fn<(ws: ElysiaWS, message: ServerMessage) => void>();
const service = createRoomService({ wsConnections: sockets, sendToClient: send });
type Payload<T> = T extends ClientMessage ? Omit<T, 'timestamp' | 'id'> : never;
function client(id: string) {
    const ws = { id, subscribe: vi.fn(), unsubscribe: vi.fn() } as unknown as ElysiaWS;
    sockets.set(id, ws);
    return {
        ws,
        act: (message: Payload<ClientMessage>) =>
            service.handleMessage(ws, { ...message, id: 'request', timestamp: 1 }),
    };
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
    const targetDeviceId = bindings.get('member')!.deviceId;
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
    await host.act({ type: 'pause' });
    expect(room().isPlaying).toBe(false);
    await host.act({ type: 'seek', time: 24 });
    expect(publish).toHaveBeenLastCalledWith(id, {
        type: 'currentTimeChanged',
        currentTime: 24,
        videoId: 'active',
    });
    await host.act({ type: 'syncPlaybackPosition', time: 45, force: true, videoId: 'old' });
    expect(room().currentTime).toBe(24);
    const tracks = [{ languageCode: 'en', displayName: 'English' }];
    await host.act({ type: 'syncCaptionTracks', videoId: 'active', tracks });
    await host.act({ type: 'syncCaptionTracks', videoId: 'old', tracks: [] });
    expect(room().captionTracks).toEqual(tracks);
    await host.act({ type: 'setCaptionsLanguage', languageCode: ' en ' });
    await host.act({ type: 'setCaptionsEnabled', enabled: true });
    await host.act({ type: 'setVolume', volume: 130 });
    await host.act({ type: 'setShowQRInPlayer', show: false });
    await host.act({ type: 'replay' });
    expect(room()).toMatchObject({
        playingNow: { id: 'active' },
        currentTime: 0,
        isPlaying: true,
        captionsEnabled: true,
        captionsLanguage: 'en',
        showQRInPlayer: false,
        volume: 100,
    });
    expect(publish).toHaveBeenLastCalledWith(id, { type: 'replay' });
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
    expect(room().participants[bindings.get('member')!.deviceId]).toMatchObject({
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
    const sync = { type: 'syncTikTokPhotoIndex', videoId, index: 1, maxIndex: 4 } as const;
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
        for (const targetDeviceId of [owner, 'absent', bindings.get('member')!.deviceId]) {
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
    await expect(host.act({ type: 'replay' })).rejects.toMatchObject({
        code: ErrorCode.INVALID_MESSAGE,
    });
    await host.act({ type: 'addVideoAndMoveToTop', video: song('one') });
    await host.act({ type: 'addVideoAndMoveToTop', video: song('one') });
    expect(room().videoQueue).toEqual([]);
    await host.act({ type: 'setAutoPlayNext', enabled: true });
    await host.act({ type: 'setAutoPlayCandidate', video: song('two'), forVideoId: 'one' });
    await host.act({ type: 'play' });
    await host.act({ type: 'syncPlaybackPosition', videoId: 'one', time: 12, force: true });
    expect(publish).toHaveBeenLastCalledWith(id, {
        type: 'currentTimeChanged',
        currentTime: 12,
        videoId: 'one',
    });
    await host.act({ type: 'nextVideo' });
    expect(room().playingNow?.id).toBe('two');
});
