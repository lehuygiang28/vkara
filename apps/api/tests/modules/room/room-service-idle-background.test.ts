import type { ElysiaWS } from 'elysia/ws';
import {
    ErrorCode,
    type Participant,
    type RawClientMessage,
    type ServerMessage,
} from '@vkara/room';
import type { ClientMessage } from '@vkara/validators/ws/client-message';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bindRoomPublisher } from '@/modules/room/room-broadcast';
import { createRoomService } from '@/modules/room/room-service';
import { createTestRoom } from '../../../../../packages/room/tests/fixtures/room';

const roomId = '1234';
const host = { id: 'host-socket' } as ElysiaWS;
const member = { id: 'member-socket' } as ElysiaWS;
const playlistUrl = 'https://youtube.com/playlist?list=PLRifuE5ieefo';
const videosUrl = 'https://www.youtube.com/watch_videos?video_ids=dQw4w9WgXcQ';
let stored: string;
const publish = vi.fn<(roomId: string, message: ServerMessage) => void>();

vi.mock('@/redis', () => {
    const redis = {
        hgetall: (key: string) => ({
            roomId,
            deviceId: key === `client:${host.id}` ? 'host' : 'member',
        }),
        get: () => stored,
        duplicate: () => redis,
        watch: vi.fn(),
        unwatch: vi.fn().mockResolvedValue('OK'),
        disconnect: vi.fn(),
        multi: () => {
            let next: string;
            return {
                set: (_key: string, value: string) => {
                    next = value;
                },
                exec: () => {
                    stored = next;
                    return [[null, 'OK']];
                },
            };
        },
    };
    return { redis };
});

const service = createRoomService({ wsConnections: new Map(), sendToClient: vi.fn() });
const act = (ws: ElysiaWS, payload: RawClientMessage) =>
    service.handleMessage(ws, { ...payload, id: 'request', timestamp: 1 });

function participant(deviceId: string, role: Participant['role'], ws: ElysiaWS): Participant {
    return {
        deviceId,
        displayName: deviceId,
        role,
        joinedAt: 0,
        lastSeen: 0,
        connectionIds: [ws.id],
        isTvConnection: role === 'host',
        isAgent: false,
    };
}

beforeEach(() => {
    stored = JSON.stringify(
        createTestRoom({
            id: roomId,
            clients: [host.id, member.id],
            participants: {
                host: participant('host', 'host', host),
                member: participant('member', 'member', member),
            },
            hostDeviceId: 'host',
        }),
    );
    publish.mockClear();
    bindRoomPublisher((id, payload) => publish(id, JSON.parse(payload)));
});

describe('idle background room updates', () => {
    it('stores and broadcasts a TV host’s settings with the derived source', async () => {
        await act(host, {
            type: 'setIdleBackgroundSettings',
            settings: {
                playlistUrl: ` ${playlistUrl} `,
                enabled: false,
                defaultMuted: true,
                autoHideMinutes: 10,
            },
        });
        const expected = {
            playlistUrl,
            playlist: { type: 'playlist', listId: 'PLRifuE5ieefo' },
            enabled: false,
            defaultMuted: true,
            autoHideMinutes: 10,
        };
        expect(JSON.parse(stored).idleBackground).toEqual(expected);
        expect(publish).toHaveBeenCalledExactlyOnceWith(roomId, {
            type: 'roomUpdate',
            room: expect.objectContaining({ idleBackground: expected }),
        });
    });

    it('rejects a member without storing or broadcasting changes', async () => {
        const before = stored;
        await expect(
            act(member, {
                type: 'setIdleBackgroundSettings',
                settings: { enabled: false },
            }),
        ).rejects.toMatchObject({ code: ErrorCode.NOT_HOST });
        expect(stored).toBe(before);
        expect(publish).not.toHaveBeenCalled();
    });

    it.each([
        { playlistUrl: 'not a YouTube playlist' },
        { enabled: 'true' },
        { defaultMuted: 1 },
        { autoHideMinutes: NaN },
        { playlist: { type: 'videos', videoIds: ['dQw4w9WgXcQ'] } },
    ])('rejects invalid input atomically: %j', async (invalid) => {
        await act(host, { type: 'setIdleBackgroundSettings', settings: { enabled: true } });
        publish.mockClear();
        const before = stored;
        const settings = { enabled: false, ...invalid };
        // Deliberately bypass the wire schema to exercise the service validation.
        await expect(
            service.handleMessage(host, {
                id: 'request',
                timestamp: 1,
                type: 'setIdleBackgroundSettings',
                settings,
            } as ClientMessage),
        ).rejects.toMatchObject({ code: ErrorCode.INVALID_MESSAGE });
        expect(stored).toBe(before);
        expect(publish).not.toHaveBeenCalled();
    });

    it('merges patches, replaces the derived source, and omits the field after a full reset', async () => {
        await act(host, {
            type: 'setIdleBackgroundSettings',
            settings: { playlistUrl, enabled: false },
        });
        await act(host, {
            type: 'setIdleBackgroundSettings',
            settings: { playlistUrl: videosUrl },
        });
        expect(JSON.parse(stored).idleBackground).toEqual({
            playlistUrl: videosUrl,
            playlist: { type: 'videos', videoIds: ['dQw4w9WgXcQ'] },
            enabled: false,
        });
        await act(host, {
            type: 'setIdleBackgroundSettings',
            settings: { playlistUrl: null },
        });
        expect(JSON.parse(stored).idleBackground).toEqual({ enabled: false });
        await act(host, {
            type: 'setIdleBackgroundSettings',
            settings: { enabled: null },
        });
        expect(JSON.parse(stored)).not.toHaveProperty('idleBackground');
        expect(publish.mock.lastCall?.[1]).not.toHaveProperty('room.idleBackground');
    });

    it('stores shuffle and startAtSeconds and resets each to its default with null', async () => {
        await act(host, {
            type: 'setIdleBackgroundSettings',
            settings: { shuffle: false, startAtSeconds: 30 },
        });
        expect(JSON.parse(stored).idleBackground).toEqual({ shuffle: false, startAtSeconds: 30 });
        expect(publish).toHaveBeenCalledExactlyOnceWith(roomId, {
            type: 'roomUpdate',
            room: expect.objectContaining({ idleBackground: { shuffle: false, startAtSeconds: 30 } }),
        });
        await act(host, {
            type: 'setIdleBackgroundSettings',
            settings: { startAtSeconds: 0 },
        });
        expect(JSON.parse(stored).idleBackground).toEqual({ shuffle: false, startAtSeconds: 0 });
        await act(host, {
            type: 'setIdleBackgroundSettings',
            settings: { shuffle: null },
        });
        expect(JSON.parse(stored).idleBackground).toEqual({ startAtSeconds: 0 });
        await act(host, {
            type: 'setIdleBackgroundSettings',
            settings: { startAtSeconds: null },
        });
        expect(JSON.parse(stored)).not.toHaveProperty('idleBackground');
    });

    it('rejects shuffle or startAtSeconds changes from a member', async () => {
        const before = stored;
        await expect(
            act(member, {
                type: 'setIdleBackgroundSettings',
                settings: { shuffle: false, startAtSeconds: 20 },
            }),
        ).rejects.toMatchObject({ code: ErrorCode.NOT_HOST });
        expect(stored).toBe(before);
        expect(publish).not.toHaveBeenCalled();
    });

    it.each([
        { shuffle: 'false' },
        { shuffle: 0 },
        { startAtSeconds: -1 },
        { startAtSeconds: 601 },
        { startAtSeconds: 2.5 },
        { startAtSeconds: '10' },
    ])('rejects invalid shuffle or startAtSeconds atomically: %j', async (invalid) => {
        await act(host, { type: 'setIdleBackgroundSettings', settings: { shuffle: false } });
        publish.mockClear();
        const before = stored;
        await expect(
            service.handleMessage(host, {
                id: 'request',
                timestamp: 1,
                type: 'setIdleBackgroundSettings',
                settings: { startAtSeconds: 5, ...invalid },
            } as ClientMessage),
        ).rejects.toMatchObject({ code: ErrorCode.INVALID_MESSAGE });
        expect(stored).toBe(before);
        expect(publish).not.toHaveBeenCalled();
    });

    it('keeps idleBackground absent from existing messages for an unconfigured room', async () => {
        await act(member, { type: 'setShowQRInPlayer', show: false });
        expect(JSON.parse(stored)).not.toHaveProperty('idleBackground');
        expect(publish).toHaveBeenCalledExactlyOnceWith(roomId, {
            type: 'roomUpdate',
            room: expect.objectContaining({ showQRInPlayer: false }),
        });
        expect(publish.mock.lastCall?.[1]).not.toHaveProperty('room.idleBackground');
    });
});
