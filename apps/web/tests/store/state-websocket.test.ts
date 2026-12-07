import { normalizePersistedRoom, type ServerMessage } from '@vkara/room';
import { afterEach, expect, it, vi } from 'vitest';

import { initializeWebSocket, useWebSocketStore } from '@/store/websocketStore';

class TestSocket {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly instances: TestSocket[] = [];

    readyState = TestSocket.CONNECTING;
    onopen: (() => void) | null = null;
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

function connect() {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', TestSocket);
    dispose = initializeWebSocket({
        url: 'wss://example.test/ws',
        messageTimeout: 500,
        heartbeatInterval: 10_000,
        heartbeatTimeout: 2_000,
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
