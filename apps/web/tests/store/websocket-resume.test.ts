import { afterEach, expect, it, vi } from 'vitest';
import { initializeWebSocket, useWebSocketStore } from '@/store/websocketStore';
import { readRoomResume, saveRoomResume } from '@/lib/room-resume';
import { ErrorCode } from '@vkara/room';

class TestSocket {
    static OPEN = 1;
    static CONNECTING = 0;
    static latest: TestSocket;
    readyState = 0;
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    sent: Record<string, unknown>[] = [];
    constructor() {
        TestSocket.latest = this;
    }
    close() {
        this.readyState = 3;
    }
    send(frame: string) {
        this.sent.push(JSON.parse(frame));
    }
    open() {
        this.readyState = TestSocket.OPEN;
        this.onopen?.();
    }
    receive(message: object) {
        this.onmessage?.({ data: JSON.stringify(message) });
    }
}

let dispose: (() => void) | undefined;
afterEach(() => {
    dispose?.();
    vi.unstubAllGlobals();
});

function openSession() {
    const records = new Map<string, string>();
    vi.stubGlobal('WebSocket', TestSocket);
    vi.stubGlobal('window', {
        location: { protocol: 'https:' },
        localStorage: {
            getItem: (key: string) => records.get(key) ?? null,
            setItem: (key: string, value: string) => records.set(key, value),
            removeItem: (key: string) => records.delete(key),
        },
    });
    dispose = initializeWebSocket({ url: 'wss://example.test/ws' });
    const socket = TestSocket.latest;
    socket.open();
    return socket;
}

it('keeps the resume proof out of UI state and retry queues, and confirms leave before another admission', () => {
    const socket = openSession();
    const { sendMessage, getPendingMessages } = useWebSocketStore.getState();
    const proof = { participantId: 'seat', token: 'private', owner: false };
    saveRoomResume('1234', proof);
    const id = sendMessage({ type: 'reJoinRoom', roomId: '1234' });
    expect(socket.sent.at(-1)).toMatchObject({
        id,
        resume: { participantId: 'seat', token: 'private' },
    });
    expect(getPendingMessages()).toEqual([]);
    socket.receive({
        type: 'roomJoined',
        requestId: 'stale',
        room: { id: '1234' },
        resumeToken: 'stale-secret',
    });
    expect(readRoomResume('1234')).toEqual(proof);
    socket.receive({
        type: 'roomJoined',
        requestId: id,
        room: { id: '1234' },
        yourParticipantId: 'seat',
    });
    expect(useWebSocketStore.getState().lastMessage).not.toHaveProperty('resumeToken');
    const oldReceive = socket.onmessage;
    useWebSocketStore.getState().forceReconnect();
    const replacement = TestSocket.latest;
    replacement.open();
    expect(sendMessage({ type: 'play' })).toBe('');
    const resumed = sendMessage({ type: 'reJoinRoom', roomId: '1234' });
    replacement.receive({ type: 'roomJoined', requestId: resumed, room: { id: '1234' } });
    oldReceive?.({ data: JSON.stringify({ type: 'roomClosed', roomId: '1234' }) });
    expect(sendMessage({ type: 'play' })).not.toBe('');
    const left = sendMessage({ type: 'leaveRoom' });
    expect(sendMessage({ type: 'joinRoom', roomId: '5678' })).toBe('');
    replacement.receive({ type: 'leftRoom', requestId: 'wrong', roomId: '1234' });
    expect(readRoomResume('1234')).toEqual(proof);
    replacement.receive({ type: 'leftRoom', requestId: left, roomId: '1234' });
    expect(readRoomResume('1234')).toBeUndefined();
    expect(sendMessage({ type: 'joinRoom', roomId: '5678' })).not.toBe('');
});

it.each(['already committed', 'not yet committed'])(
    'reconciles a lost leave confirmation: %s',
    (outcome) => {
        const socket = openSession();
        const { sendMessage, forceReconnect } = useWebSocketStore.getState();
        const original = { participantId: 'original', token: 'original-proof', owner: false };
        const newer = { participantId: 'newer', token: 'newer-proof', owner: false };
        saveRoomResume('1234', original);
        const joined = sendMessage({ type: 'reJoinRoom', roomId: '1234' });
        socket.receive({ type: 'roomJoined', requestId: joined, room: { id: '1234' } });
        const leave = sendMessage({ type: 'leaveRoom' });
        saveRoomResume('1234', newer);
        forceReconnect();
        const replacement = TestSocket.latest;
        replacement.open();
        const retry = replacement.sent.find((frame) => frame.type === 'reJoinRoom');
        expect(retry).toMatchObject({ resume: { participantId: original.participantId } });
        if (outcome === 'already committed') {
            replacement.receive({
                type: 'errorWithCode',
                code: ErrorCode.RESUME_DENIED,
                requestId: retry?.id,
            });
        } else {
            replacement.receive({ type: 'roomJoined', requestId: retry?.id, room: { id: '1234' } });
            expect(replacement.sent.at(-1)).toMatchObject({ type: 'leaveRoom', id: leave });
            replacement.receive({ type: 'leftRoom', requestId: leave, roomId: '1234' });
        }
        expect(readRoomResume('1234')).toEqual(newer);
        expect(sendMessage({ type: 'joinRoom', roomId: '5678' })).not.toBe('');
    },
);
