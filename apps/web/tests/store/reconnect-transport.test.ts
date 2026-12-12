// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ErrorCode, type ServerMessage } from '@vkara/room';
import { createTestRoom } from '../../../../packages/room/tests/fixtures/room';
import type { ClientMessage } from '@vkara/validators/ws/client-message';
import { readRoomResume, saveRoomResume } from '@/lib/room-resume';
import { initializeWebSocket, useWebSocketStore } from '@/store/websocketStore';
import type { WebSocketConfig } from '@/types/websocket.type';

class Socket {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSED = 3;
    readyState = Socket.CONNECTING;
    onopen?: (() => void) | null;
    onclose?: (() => void) | null;
    onerror?: (() => void) | null;
    onmessage?: ((event: { data: string }) => void) | null;
    sent: ClientMessage[] = [];
    failSend = false;

    constructor() {
        dial();
        sockets.push(this);
    }

    open() {
        this.readyState = Socket.OPEN;
        this.onopen?.();
    }

    close() {
        this.readyState = Socket.CLOSED;
        this.onclose?.();
    }

    send(data: string) {
        if (this.failSend) throw new Error('transport write failed');
        this.sent.push(JSON.parse(data));
    }

    receive(message: ServerMessage) {
        this.onmessage?.({ data: JSON.stringify(message) });
    }

    pong() {
        this.receive({ type: 'pong' });
    }
}

const dial = vi.fn<() => void>();
const sockets: Socket[] = [];
const ws = useWebSocketStore.getState;
function send(message: Parameters<ReturnType<typeof ws>['sendMessage']>[0]) {
    const id: unknown = ws().sendMessage(message);
    if (typeof id !== 'string') throw new Error('Expected a WebSocket request ID');
    return id;
}
const room = createTestRoom({ id: '1234', hostDeviceId: 'host' });
const proof = { token: 'current-proof', participantId: 'host', owner: true };
let dispose: (() => void) | undefined;

function start(config: Partial<WebSocketConfig> = {}) {
    dispose = initializeWebSocket({ url: 'wss://test.invalid/ws', ...config });
}

function admit(socket: Socket) {
    const requestId = send({ type: 'createRoom', displayName: 'Host' });
    expect(requestId).not.toBe('');
    socket.receive({
        type: 'roomJoined',
        room,
        requestId,
        yourId: 'connection',
        yourParticipantId: 'host',
        resumeToken: proof.token,
    });
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    vi.stubGlobal('WebSocket', Socket);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
    dispose?.();
    dispose = undefined;
    useWebSocketStore.setState(useWebSocketStore.getInitialState());
    localStorage.clear();
    sessionStorage.clear();
    sockets.length = 0;
    dial.mockReset();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it('retries the same unacknowledged command three times and retires only the matching ACK', () => {
    start({ messageTimeout: 1000 });
    const [socket] = sockets;
    socket.open();
    socket.pong();
    admit(socket);
    const acknowledged = send({ type: 'play' });
    const unacknowledged = send({ type: 'pause', observation: { playbackEpoch: 0, revision: 0 } });
    socket.receive({ type: 'ack', messageId: acknowledged });
    expect(ws().isMessagePending(acknowledged)).toBe(false);
    expect(ws().getPendingMessages()).toMatchObject([{ id: unacknowledged, type: 'pause' }]);

    const transmissions = () => socket.sent.filter(({ id }) => id === unacknowledged);
    const [original] = transmissions();
    vi.advanceTimersByTime(1000);
    expect(transmissions()).toEqual([original]);
    vi.advanceTimersByTime(1000);
    expect(transmissions()).toEqual([original, original]);
    vi.advanceTimersByTime(6000);
    expect(transmissions()).toEqual([original, original, original, original]);
    expect(socket.sent.filter(({ id }) => id === acknowledged)).toHaveLength(1);
    expect(ws().getPendingMessages()).toEqual([]);
});

it('resumes when re-entering the same room code after reconnecting', () => {
    start();
    const [first] = sockets;
    first.open();
    admit(first);
    saveRoomResume(room.id, proof);
    first.close();
    vi.advanceTimersByTime(400);
    const second = sockets[1];
    second.open();
    const resumed = send({ type: 'joinRoom', roomId: room.id });
    expect(resumed).not.toBe('');
    expect(second.sent.at(-1)).toMatchObject({
        type: 'reJoinRoom',
        roomId: room.id,
        resume: { participantId: proof.participantId },
    });
});

it('clears stale commands on reconnect and ignores malformed input without interrupting admission', () => {
    start();
    const [first] = sockets;
    first.open();
    admit(first);
    const pending = send({ type: 'pause', observation: { playbackEpoch: 0, revision: 0 } });
    expect(ws().isMessagePending(pending)).toBe(true);
    first.onerror?.();
    vi.advanceTimersByTime(400);
    const second = sockets[1];
    second.open();
    expect(ws().getPendingMessages()).toEqual([]);
    expect(ws().sendMessage({ type: 'play' })).toBe('');
    const requestId = send({ type: 'reJoinRoom', roomId: room.id });
    second.onmessage?.({ data: '{broken' });
    second.receive({
        type: 'roomJoined',
        requestId,
        room: { ...room, id: '5678' },
        yourId: 'wrong',
    });
    expect(ws().sendMessage({ type: 'play' })).toBe('');
    second.receive({ type: 'roomJoined', requestId, room, yourId: 'replacement' });
    expect(ws().sendMessage({ type: 'play' })).not.toBe('');
    expect(second.sent.map(({ type }) => type)).toEqual(['ping', 'reJoinRoom', 'play']);
});

it('backs off failed dials up to the retry limit and can be woken explicitly', () => {
    dial.mockImplementationOnce(() => {
        throw new Error('offline');
    });
    dial.mockImplementationOnce(() => {
        throw new Error('still offline');
    });
    start({ reconnectAttempts: 1, initialRetryDelay: 1000 });
    vi.advanceTimersByTime(999);
    expect(dial).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(dial).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(30000);
    expect(dial).toHaveBeenCalledTimes(2);
    ws().forceReconnect();
    sockets[0].open();
    expect(ws().connectionStatus).toBe('OPEN');
});

it('replaces the transport immediately if a heartbeat cannot be written', () => {
    start();
    const [first] = sockets;
    first.failSend = true;
    first.open();
    expect(sockets).toHaveLength(2);
    sockets[1].open();
    expect(sockets[1].sent).toMatchObject([{ type: 'ping' }]);
});

it('cancels a retry scheduled by a write failure when the user disconnects', () => {
    start();
    const [socket] = sockets;
    socket.open();
    admit(socket);
    socket.failSend = true;
    ws().sendMessage({ type: 'pause', observation: { playbackEpoch: 0, revision: 0 } });
    expect(ws().connectionStatus).toBe('CONNECTING');
    ws().disconnect();
    vi.advanceTimersByTime(30_000);
    expect(ws().connectionStatus).toBe('CLOSED');
    expect(socket.readyState).toBe(Socket.CLOSED);
    expect(sockets).toHaveLength(1);
});

it('retires a still-OPEN socket after a command write throws and never retries that command after newer control', () => {
    start({ messageTimeout: 500 });
    const [first] = sockets;
    first.open();
    first.pong();
    admit(first);
    send({ type: 'play' }); // Unacknowledged on the retiring connection.

    first.failSend = true;
    send({ type: 'pause', observation: { playbackEpoch: 0, revision: 0 } });
    first.failSend = false;
    const whileRecovering = send({ type: 'play' });
    vi.advanceTimersByTime(1000); // Past both the reconnect delay and the first ACK retry check.
    expect(first.sent.map(({ type }) => type)).toEqual(['ping', 'createRoom', 'play']);
    expect(first.readyState).toBe(Socket.CLOSED);
    expect(whileRecovering).toBe('');
    expect(ws().getPendingMessages()).toEqual([]);
    expect(sockets).toHaveLength(2);

    const second = sockets[1];
    second.open();
    second.pong();
    expect(send({ type: 'play' })).toBe('');
    const requestId = send({ type: 'reJoinRoom', roomId: room.id });
    second.receive({ type: 'roomJoined', requestId, room, yourId: 'replacement' });
    const newer = send({ type: 'play' });
    expect(newer).not.toBe('');
    second.receive({ type: 'ack', messageId: newer });
    vi.advanceTimersByTime(2000);
    expect(second.sent.map(({ type }) => type)).toEqual(['ping', 'reJoinRoom', 'play']);
});

it('drops queued room commands on recovery without interfering with heartbeats', () => {
    start({ messageTimeout: 500, heartbeatTimeout: 1000 });
    const [socket] = sockets;
    socket.open();
    admit(socket);
    ws().sendMessage({ type: 'play' });
    ws().sendMessage({ type: 'ping' });
    expect(ws().getPendingMessages()).toMatchObject([{ type: 'play' }]);
    ws().clearRoomScopedMessages();
    socket.pong();
    vi.advanceTimersByTime(4000);
    expect(ws().getPendingMessages()).toEqual([]);
    expect(socket.sent.map(({ type }) => type)).toEqual(['ping', 'createRoom', 'play', 'ping']);
    expect(ws().connectionStatus).toBe('OPEN');
});

it('does not expose a session or queue commands before transport initialization', () => {
    expect(ws()).toMatchObject({ connectionStatus: 'CLOSED', lastMessage: null });
    expect(ws().isMessagePending('unknown')).toBe(false);
    expect(ws().getPendingMessages()).toEqual([]);
    expect(ws().sendMessage({ type: 'play' })).toBe('');
    ws().clearRoomScopedMessages();
    ws().clearPendingMessages();
    expect(sockets).toEqual([]);
});

it('defers rate-limited resumption for one minute without forgetting the seat', () => {
    start({ heartbeatInterval: 120_000 });
    const [first] = sockets;
    first.open();
    first.pong();
    saveRoomResume(room.id, proof);
    const requestId = send({ type: 'reJoinRoom', roomId: room.id });
    first.receive({ type: 'errorWithCode', code: ErrorCode.RESUME_RATE_LIMITED, requestId });
    vi.advanceTimersByTime(59_999);
    expect(sockets).toHaveLength(1);
    expect(first.sent.map(({ type }) => type)).toEqual(['ping', 'reJoinRoom']);
    expect(readRoomResume(room.id)).toEqual(proof);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
});

it('carries an unsent admission across a failed handshake without duplicating it', () => {
    start({ messageTimeout: 500 });
    const [first] = sockets;
    const requestId = send({ type: 'joinRoom', roomId: room.id });
    expect(requestId).not.toBe('');
    expect(ws().sendMessage({ type: 'createRoom' })).toBe('');
    expect(first.sent).toEqual([]);
    first.close();
    vi.advanceTimersByTime(1000);
    const second = sockets[1];
    second.open();
    expect(second.sent.filter(({ type }) => type !== 'ping')).toMatchObject([
        { type: 'joinRoom', id: requestId, roomId: room.id },
    ]);
    second.receive({ type: 'roomJoined', requestId, yourId: 'replacement', room });
    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(2);
    expect(ws().lastMessage).toMatchObject({ type: 'roomJoined', requestId });
});

it.each(['createRoom', 'joinRoom', 'reJoinRoom'] as const)(
    'resends the same %s admission on a new socket when its first write throws',
    (type) => {
        start({ messageTimeout: 1500 });
        const [first] = sockets;
        if (type !== 'joinRoom') first.open();
        if (type === 'reJoinRoom') saveRoomResume(room.id, proof);
        const write = vi.spyOn(first, 'send').mockImplementationOnce(() => {
            throw new Error('transport write failed');
        });
        const requestId =
            type === 'reJoinRoom'
                ? send({ type, roomId: room.id })
                : type === 'joinRoom'
                  ? send({ type, roomId: room.id, password: 'room-password' })
                  : send({ type });
        if (type === 'joinRoom') first.open(); // First write happens during the open flush.
        expect(requestId).not.toBe('');
        expect(first.sent.filter((message) => message.type === type)).toEqual([]);
        expect(ws().getPendingMessages()).toEqual([]);

        // A subsequent close event must not discard the frame whose write threw.
        first.onclose?.();
        vi.advanceTimersByTime(400);
        const second = sockets[1];
        expect(second).toBeDefined();
        if (type === 'reJoinRoom') {
            expect(readRoomResume(room.id)).toEqual(proof);
            saveRoomResume(room.id, { ...proof, token: 'different-proof' });
        }
        second.open();
        second.pong();
        expect(second.sent.filter((message) => message.type === type)).toEqual([
            JSON.parse(write.mock.calls[0][0]),
        ]);
        expect(ws().getPendingMessages()).toEqual([]);
        second.receive({
            type: 'roomJoined',
            requestId,
            room,
            yourId: 'replacement',
            yourParticipantId: proof.participantId,
            resumeToken: 'confirmed-proof',
        });
        expect(readRoomResume(room.id)).toEqual({ ...proof, token: 'confirmed-proof' });
        expect(ws().lastMessage).toMatchObject({ type: 'roomJoined', requestId });
        expect(ws().lastMessage).not.toHaveProperty('resumeToken');
        vi.advanceTimersByTime(1500);
        expect(sockets).toHaveLength(2);
    },
);

it.each(['close', 'timeout'] as const)(
    'does not resend a successfully written admission with unknown outcome after %s',
    (failure) => {
        start({ messageTimeout: 500 });
        const [first] = sockets;
        const requestId = send({ type: 'createRoom' });
        first.open();
        expect(first.sent.filter(({ type }) => type === 'createRoom')).toMatchObject([
            { id: requestId },
        ]);
        if (failure === 'close') first.close();
        vi.advanceTimersByTime(failure === 'close' ? 400 : 500);
        const second = sockets[1];
        second.open();
        expect(second.sent.map(({ type }) => type)).toEqual(['ping']);
        expect(ws().lastMessage).toBeNull();
        expect(readRoomResume(room.id)).toBeUndefined();
        expect(send({ type: 'createRoom' })).not.toBe('');
    },
);

it.each(['timeout', 'error'])(
    'reconciles a leave after %s and retains the owner resume proof',
    (failure) => {
        start({ messageTimeout: 500 });
        const [first] = sockets;
        first.open();
        admit(first);
        const leaveId = send({ type: 'leaveRoom' });
        if (failure === 'error') {
            first.receive({
                type: 'errorWithCode',
                code: ErrorCode.NOT_IN_ROOM,
                requestId: leaveId,
            });
        } else {
            vi.advanceTimersByTime(500);
        }
        const second = sockets[1];
        second.open();
        const resume = second.sent.find(({ type }) => type === 'reJoinRoom');
        expect(resume).toMatchObject({ roomId: room.id, resume: { token: proof.token } });
        second.receive({ type: 'roomJoined', requestId: resume?.id, room, yourId: 'replacement' });
        expect(second.sent.at(-1)).toMatchObject({ type: 'leaveRoom', id: leaveId });
        second.receive({
            type: 'kicked',
            reason: 'removed',
            roomId: room.id,
            participantId: 'other-seat',
        });
        expect(ws().sendMessage({ type: 'play' })).toBe('');
        expect(ws().lastMessage).toMatchObject({ type: 'roomJoined' });
        second.receive({ type: 'leftRoom', requestId: leaveId, roomId: room.id });
        expect(readRoomResume(room.id)).toEqual(proof);
        expect(ws().lastMessage).toMatchObject({ type: 'leftRoom' });
    },
);
