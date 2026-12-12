import { normalizePersistedRoom, type ServerMessage } from '@vkara/room';
import { afterEach, expect, it, vi } from 'vitest';
import { forgetRoomResume, saveRoomResume } from '@/lib/room-resume';

import { initializeWebSocket, useWebSocketStore } from '@/store/websocketStore';
import type { WebSocketConfig } from '@/types/websocket.type';

class TestSocket {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly instances: TestSocket[] = [];

    readyState = TestSocket.CONNECTING;
    onopen: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    readonly sent: unknown[] = [];

    constructor() {
        TestSocket.instances.push(this);
    }

    open() {
        this.readyState = TestSocket.OPEN;
        this.onopen?.();
    }

    close() {
        this.readyState = 3;
    }

    send(frame: string) {
        this.sent.push(JSON.parse(frame));
    }

    receive(message: ServerMessage) {
        this.onmessage?.({ data: JSON.stringify(message) });
    }

    requestId(type: string) {
        for (const frame of this.sent) {
            if (
                frame &&
                typeof frame === 'object' &&
                'type' in frame &&
                frame.type === type &&
                'id' in frame &&
                typeof frame.id === 'string' &&
                frame.id
            ) {
                return frame.id;
            }
        }
        throw new Error(`Expected an outgoing ${type} request with an ID`);
    }

    static latest() {
        const socket = TestSocket.instances.at(-1);
        if (!socket) throw new Error('Expected a WebSocket connection');
        return socket;
    }
}

const ws = useWebSocketStore.getState;
let dispose: (() => void) | undefined;

function connect(overrides: Partial<WebSocketConfig> = {}) {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', TestSocket);
    dispose = initializeWebSocket({
        url: 'wss://example.test/ws',
        messageTimeout: 500,
        heartbeatInterval: 10_000,
        heartbeatTimeout: 2_000,
        ...overrides,
    });
    return TestSocket.latest();
}

afterEach(() => {
    dispose?.();
    dispose = undefined;
    TestSocket.instances.length = 0;
    useWebSocketStore.setState(useWebSocketStore.getInitialState(), true);
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('times out a queued admission after sending it, then accepts only the new admission', () => {
    const firstSocket = connect();
    const message = { type: 'joinRoom', roomId: '1234', displayName: 'Remote' } as const;
    ws().sendMessage(message);
    expect(firstSocket.sent).toEqual([]);
    vi.advanceTimersByTime(500);
    expect(TestSocket.instances).toHaveLength(1);

    firstSocket.open();
    const expired = firstSocket.requestId('joinRoom');
    expect(firstSocket.sent).toContainEqual(expect.objectContaining(message));
    vi.advanceTimersByTime(500);
    expect(ws().connectionStatus).toBe('CONNECTING');
    expect(TestSocket.instances).toHaveLength(2);

    const replacement = TestSocket.latest();
    replacement.open();
    expect(replacement.sent).toEqual([expect.objectContaining({ type: 'ping' })]);
    ws().sendMessage(message);
    const current = replacement.requestId('joinRoom');
    const room = normalizePersistedRoom({ id: '1234' });
    if (!room) throw new Error('Expected a room fixture');
    const joined = { type: 'roomJoined', room, yourId: 'replacement' } as const;

    replacement.receive({ ...joined, requestId: expired });
    expect(ws().lastMessage).toBeNull();
    ws().sendMessage({ type: 'play' });
    expect(replacement.sent).toHaveLength(2);
    replacement.receive({ ...joined, requestId: current });
    expect(ws().lastMessage).toMatchObject({ requestId: current, yourId: 'replacement' });
    ws().sendMessage({ type: 'play' });
    expect(replacement.sent.at(-1)).toMatchObject({ type: 'play' });
});

it('retries unacknowledged commands but stops once their ACK arrives', () => {
    const socket = connect();
    const room = normalizePersistedRoom({ id: '1234' });
    if (!room) throw new Error('Expected a room fixture');
    socket.open();
    socket.receive({ type: 'pong' });
    ws().sendMessage({ type: 'joinRoom', roomId: room.id, displayName: 'Remote' });
    const requestId = socket.requestId('joinRoom');
    socket.receive({ type: 'roomJoined', room, requestId, yourId: 'socket' });
    ws().sendMessage({ type: 'play' });
    const commandId = socket.requestId('play');
    const command = socket.sent.at(-1);
    expect(socket.sent).toHaveLength(3);

    vi.advanceTimersByTime(1_000);
    expect(socket.sent).toHaveLength(4);
    expect(socket.sent.at(-1)).toEqual(command);
    socket.receive({ type: 'ack', messageId: commandId });
    vi.advanceTimersByTime(4_000);

    expect(ws().isMessagePending(commandId)).toBe(false);
    expect(socket.sent).toHaveLength(4);
    expect(ws().lastMessage?.type).toBe('roomJoined');
});

it('keeps a live socket after pong and reconnects when the next heartbeat goes unanswered', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const socket = connect();
    socket.open();
    const epoch = ws().connectionEpoch;
    expect(socket.sent).toEqual([expect.objectContaining({ type: 'ping' })]);

    socket.receive({ type: 'pong' });
    vi.advanceTimersByTime(10_000);
    expect(ws().connectionStatus).toBe('OPEN');
    expect(socket.sent).toEqual([
        expect.objectContaining({ type: 'ping' }),
        expect.objectContaining({ type: 'ping' }),
    ]);

    vi.advanceTimersByTime(2_000);
    expect(ws().connectionStatus).toBe('CONNECTING');
    expect(TestSocket.instances).toHaveLength(2);
    TestSocket.latest().open();
    expect(ws()).toMatchObject({ connectionStatus: 'OPEN', connectionEpoch: epoch + 1 });
});

it('does not retry a seek or replay that could overwrite a newer operator command', () => {
    const socket = connect();
    const room = normalizePersistedRoom({ id: '1234' });
    if (!room) throw new Error('Expected a room fixture');
    socket.open();
    socket.receive({ type: 'pong' });
    ws().sendMessage({ type: 'joinRoom', roomId: room.id });
    socket.receive({ type: 'roomJoined', room, requestId: socket.requestId('joinRoom'), yourId: 'socket' });
    ws().sendMessage({ type: 'seek', time: 25, commandId: 'old-seek', playbackEpoch: 1 });
    ws().sendMessage({ type: 'replay', commandId: 'new-replay', playbackEpoch: 1 });
    vi.advanceTimersByTime(4_000);
    expect(socket.sent.slice(2)).toEqual([
        expect.objectContaining({ type: 'seek', commandId: 'old-seek', requiresAck: false }),
        expect.objectContaining({ type: 'replay', commandId: 'new-replay', requiresAck: false }),
    ]);
});

it('drops unacknowledged commands after three retries and does not replay a cleared room command', () => {
    const socket = connect();
    const room = normalizePersistedRoom({ id: '1234' });
    if (!room) throw new Error('Expected a room fixture');
    socket.open();
    socket.receive({ type: 'pong' });
    ws().sendMessage({ type: 'joinRoom', roomId: room.id });
    socket.receive({
        type: 'roomJoined',
        room,
        requestId: socket.requestId('joinRoom'),
        yourId: 'socket',
    });
    ws().sendMessage({ type: 'play' });
    const play = socket.requestId('play');
    const command = socket.sent.at(-1);
    expect(ws().getPendingMessages()).toEqual([command]);
    vi.advanceTimersByTime(4_000);
    expect(socket.sent.slice(2)).toEqual([command, command, command, command]);
    expect(ws().isMessagePending(play)).toBe(false);

    ws().sendMessage({ type: 'pause', observation: { playbackEpoch: 0, revision: 0 } });
    const pause = socket.requestId('pause');
    expect(ws().isMessagePending(pause)).toBe(true);
    ws().clearRoomScopedMessages();
    const count = socket.sent.length;
    vi.advanceTimersByTime(1_000);
    expect(ws().getPendingMessages()).toEqual([]);
    expect(socket.sent).toHaveLength(count);
});

it('recovers from a socket error once the backoff elapses, then stops at the retry limit', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const first = connect({ reconnectAttempts: 1, initialRetryDelay: 600 });
    const obsoleteReceive = first.onmessage;
    first.onerror?.();
    expect(first.readyState).toBe(3);
    obsoleteReceive?.({ data: JSON.stringify({ type: 'roomNotFound' }) });
    expect(ws().lastMessage).toBeNull();
    vi.advanceTimersByTime(599);
    expect(TestSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    const replacement = TestSocket.latest();
    expect(replacement).not.toBe(first);
    replacement.onerror?.();
    vi.advanceTimersByTime(10_000);
    expect(TestSocket.instances).toHaveLength(2);
    expect(log).toHaveBeenCalledWith('Max reconnection attempts reached');
});

it('replaces a transport that throws on heartbeat send and ignores malformed frames on the replacement', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const first = connect();
    const failure = new Error('socket write failed');
    vi.spyOn(first, 'send').mockImplementation(() => {
        throw failure;
    });
    first.open();
    expect(first.readyState).toBe(3);
    expect(log).toHaveBeenCalledWith('Heartbeat send failed:', failure);
    const replacement = TestSocket.latest();
    expect(replacement).not.toBe(first);
    replacement.open();
    replacement.onmessage?.({ data: '<not JSON>' });
    expect(log).toHaveBeenCalledWith('Invalid WebSocket response');
    expect(ws()).toMatchObject({ connectionStatus: 'OPEN', lastMessage: null });
    replacement.receive({ type: 'roomNotFound' });
    expect(ws().lastMessage).toMatchObject({ type: 'roomNotFound' });
});

it('connect is idempotent while dialing and while open, and disconnect cancels a queued retry', () => {
    const socket = connect({ initialRetryDelay: 600 });
    ws().connect();
    expect(TestSocket.instances).toEqual([socket]);
    socket.open();
    ws().connect();
    expect(TestSocket.instances).toEqual([socket]);

    vi.spyOn(socket, 'close').mockImplementationOnce(() => { throw new Error('already closed'); });
    socket.onerror?.();
    expect(ws().connectionStatus).toBe('CONNECTING');
    ws().disconnect();
    vi.advanceTimersByTime(10_000);
    expect(ws().connectionStatus).toBe('CLOSED');
    expect(TestSocket.instances).toEqual([socket]);
});

it('rejects seat changes while joined and replaces a socket manually during connection backoff', () => {
    const socket = connect({ initialRetryDelay: 600 });
    const room = normalizePersistedRoom({ id: '1234' });
    if (!room) throw new Error('Expected a room fixture');
    socket.open();
    ws().sendMessage({ type: 'joinRoom', roomId: room.id });
    socket.receive({ type: 'roomJoined', room, requestId: socket.requestId('joinRoom'), yourId: 'socket' });
    expect(ws().sendMessage({ type: 'joinRoom', roomId: '5678' })).toBe('');
    expect(ws().sendMessage({ type: 'reJoinRoom', roomId: '5678' })).toBe('');
    expect(socket.sent).toHaveLength(2);

    socket.onerror?.();
    ws().connect();
    const replacement = TestSocket.latest();
    replacement.open();
    replacement.receive({ type: 'pong' });
    vi.advanceTimersByTime(600);
    expect(TestSocket.instances).toHaveLength(2);
    expect(ws().sendMessage({ type: 'leaveRoom' })).not.toBe('');
    expect(replacement.sent).toEqual([expect.objectContaining({ type: 'ping' })]);
});

it('does not send a resume credential before the socket opens and preserves password admission', () => {
    const socket = connect();
    const credential = { participantId: 'seat', token: 'previous-token', owner: false };
    saveRoomResume('4321', credential);
    expect(ws().sendMessage({ type: 'reJoinRoom', roomId: '4321' })).toBe('');
    expect(ws().sendMessage({ type: 'leaveRoom' })).toBe('');
    socket.open();
    expect(ws().sendMessage({ type: 'joinRoom', roomId: '4321', password: 'new-password' })).not.toBe('');
    expect(socket.sent.at(-1)).toMatchObject({ type: 'joinRoom', password: 'new-password' });
    forgetRoomResume('4321', credential);
});

it('abandons commands from a failed socket and keeps its retry from surviving disposal', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const socket = connect();
    const room = normalizePersistedRoom({ id: '1234' });
    if (!room) throw new Error('Expected a room fixture');
    socket.open();
    socket.receive({ type: 'pong' });
    ws().sendMessage({ type: 'joinRoom', roomId: room.id });
    socket.receive({ type: 'roomJoined', room, requestId: socket.requestId('joinRoom'), yourId: 'socket' });

    vi.spyOn(socket, 'send').mockImplementationOnce(() => { throw new Error('cannot send'); });
    ws().sendMessage({ type: 'play' });
    expect(ws().getPendingMessages()).toEqual([expect.objectContaining({ type: 'play' })]);
    expect(ws().connectionStatus).toBe('CONNECTING');
    ws().forceReconnect();
    const replacement = TestSocket.latest();
    replacement.open();
    expect(ws().getPendingMessages()).toEqual([]);
    expect(replacement.sent).toEqual([expect.objectContaining({ type: 'ping' })]);

    replacement.onerror?.();
    dispose?.();
    vi.advanceTimersByTime(10000);
    expect(TestSocket.instances).toHaveLength(2);
});
