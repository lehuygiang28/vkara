// @vitest-environment happy-dom
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ErrorCode, type ServerMessage } from '@vkara/room';
import { createTestRoom } from '../../../../packages/room/tests/fixtures/room';
import type { ClientMessage } from '@vkara/validators/ws/client-message';
import { readRoomResume, saveRoomResume } from '@/lib/room-resume';
import { WebSocketProvider, useWebSocket } from '@/providers/websocket-provider';
import { useWebSocketStore } from '@/store/websocketStore';
import { useYouTubeStore } from '@/store/youtubeStore';

let search = '';
let pathname = '/';
const env = { NEXT_PUBLIC_WS_URL: 'wss://test.invalid/ws', NEXT_PUBLIC_API_URL: '' };
vi.mock('next/navigation', () => ({
    usePathname: () => pathname,
    useSearchParams: () => new URLSearchParams(search),
}));
vi.mock('@/env', () => ({
    get env() {
        return env;
    },
}));

class Socket {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    readyState = Socket.CONNECTING;
    onopen?: (() => void) | null;
    onclose?: (() => void) | null;
    onmessage?: ((event: { data: string }) => void) | null;
    frames: ClientMessage[] = [];

    constructor(readonly url: string) {
        sockets.push(this);
    }

    open() {
        act(() => {
            this.readyState = Socket.OPEN;
            this.onopen?.();
        });
    }

    close() {
        this.readyState = 3;
        this.onclose?.();
    }

    send(data: string) {
        this.frames.push(JSON.parse(data));
    }

    receive(message: ServerMessage) {
        act(() => this.onmessage?.({ data: JSON.stringify(message) }));
    }

    get requests() {
        return this.frames.filter(({ type }) => type !== 'ping');
    }
}

const sockets: Socket[] = [];
const youtube = useYouTubeStore.getState;
const room = createTestRoom({ id: '1234', hostDeviceId: 'host', volume: 28, currentTime: 17 });
const proof = { token: 'saved-proof', participantId: 'host', owner: true };
let root: ReturnType<typeof createRoot>;
let unsubscribe: (() => void) | undefined;

function Consumer() {
    const { connectionStatus, ensureConnectedAndSend, isRoomSessionReady } = useWebSocket();
    return h(
        'button',
        {
            onClick: () => ensureConnectedAndSend({ type: 'joinRoom', roomId: room.id }),
        },
        `${connectionStatus}:${isRoomSessionReady}`,
    );
}

async function mount() {
    await act(async () => root.render(h(WebSocketProvider, { children: h(Consumer) })));
    return sockets[0];
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('WebSocket', Socket);
    youtube().setLayoutMode('remote');
    root = createRoot(document.body.appendChild(document.createElement('main')));
});

afterEach(() => {
    unsubscribe?.();
    unsubscribe = undefined;
    act(() => root.unmount());
    useWebSocketStore.setState(useWebSocketStore.getInitialState());
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    localStorage.clear();
    sessionStorage.clear();
    document.body.replaceChildren();
    sockets.length = 0;
    search = '';
    pathname = '/';
    env.NEXT_PUBLIC_WS_URL = 'wss://test.invalid/ws';
    env.NEXT_PUBLIC_API_URL = '';
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('wakes only in the foreground and cancels the scheduled reconnect on a BFCache restore', async () => {
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const first = await mount();
    first.open();
    act(() => first.close());
    act(() => {
        window.dispatchEvent(new Event('online'));
        document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(sockets).toHaveLength(1);
    visible.mockReturnValue('visible');
    act(() => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false })));
    expect(sockets).toHaveLength(1);
    act(() => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })));
    expect(sockets).toHaveLength(2);
    act(() => {
        vi.advanceTimersByTime(800);
    });
    expect(sockets).toHaveLength(2);
    sockets[1].open();
    act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
    });
    expect(document.body.textContent).toBe('OPEN:true');
    expect(sockets[1].requests).toEqual([]);
});

it('queues a user join while connecting and sends it only after the socket opens', async () => {
    const socket = await mount();
    act(() => document.querySelector('button')?.click());
    expect(socket.requests).toEqual([]);
    socket.open();
    expect(socket.requests).toMatchObject([{ type: 'joinRoom', roomId: room.id }]);
});

it.each([
    {
        query: 'password=%20private%20',
        saved: false,
        expected: { type: 'joinRoom', password: 'private', isAgent: false },
    },
    { query: '', saved: true, expected: { type: 'reJoinRoom', resume: { token: proof.token } } },
    {
        query: 'joinToken=invite-token&password=ignored',
        saved: true,
        expected: { type: 'joinRoom', joinToken: 'invite-token', isAgent: true },
    },
])('chooses the correct admission for invite query $query', async ({ query, saved, expected }) => {
    search = `roomId=${room.id}&${query}`;
    if (saved) saveRoomResume(room.id, proof);
    const socket = await mount();
    socket.open();
    expect(socket.requests).toMatchObject([{ roomId: room.id, ...expected }]);
});

it.each(['remote', 'player'] as const)(
    'drops a cold %s room that has no resume proof',
    async (layout) => {
        youtube().setLayoutMode(layout);
        youtube().setRoom(room);
        const socket = await mount();
        socket.open();
        expect(youtube()).toMatchObject({ room: null, tvSuppressAutoCreate: layout === 'player' });
        expect(socket.requests).toEqual([]);
    },
);

it('restores the TV snapshot once, ignoring repeated failures and late admission from the old room', async () => {
    youtube().setLayoutMode('player');
    youtube().setRoom(room);
    saveRoomResume(room.id, proof);
    const socket = await mount();
    let previous: ServerMessage | null | undefined;
    unsubscribe = useWebSocketStore.subscribe(({ lastMessage }) => {
        if (!lastMessage || lastMessage === previous) return;
        previous = lastMessage;
        youtube().handleServerMessage(lastMessage, (key) => key, { isTvLayout: true });
    });
    socket.open();
    const [resume] = socket.requests;
    const notFound = {
        type: 'errorWithCode',
        code: ErrorCode.REJOIN_ROOM_NOT_FOUND,
        requestId: resume.id,
    } satisfies ServerMessage;
    socket.receive(notFound);
    socket.receive(notFound);
    socket.receive({ type: 'errorWithCode', code: ErrorCode.NOT_IN_ROOM });
    expect(socket.requests).toMatchObject([
        { type: 'reJoinRoom' },
        { type: 'createRoom', preferredRoomId: room.id, restore: { volume: 28, currentTime: 17 } },
    ]);
    const joined = {
        type: 'roomJoined',
        room,
        yourId: 'tv',
        yourParticipantId: 'host',
    } satisfies ServerMessage;
    socket.receive({ ...joined, requestId: resume.id });
    expect(youtube().room).toBeNull();
    expect(youtube().tvLobbyBanner?.title).toBe('roomNotFound');
    socket.receive({ ...joined, requestId: socket.requests[1].id, resumeToken: 'replacement' });
    expect(youtube().room?.id).toBe(room.id);
    expect(youtube().tvLobbyBanner).toBeNull();
    expect(readRoomResume(room.id)?.token).toBe('replacement');
    socket.receive({ type: 'errorWithCode', code: ErrorCode.NOT_IN_ROOM });
    expect(socket.requests.at(-1)).toMatchObject({
        type: 'reJoinRoom',
        resume: { token: 'replacement' },
    });
});

it('opens a fresh TV room when the dedicated TV route has no prior session', async () => {
    pathname = '/tv';
    const socket = await mount();
    socket.open();
    expect(socket.requests).toMatchObject([{ type: 'createRoom', isTvClient: true }]);
});

it('does not retry an abandoned remote room on a late NOT_IN_ROOM', async () => {
    youtube().setRoom(room);
    saveRoomResume(room.id, proof);
    const socket = await mount();
    socket.open();
    socket.receive({
        type: 'errorWithCode',
        code: ErrorCode.REJOIN_ROOM_NOT_FOUND,
        requestId: socket.requests[0].id,
    });
    socket.receive({ type: 'errorWithCode', code: ErrorCode.NOT_IN_ROOM });
    expect(socket.requests).toHaveLength(1);
    expect(sockets).toHaveLength(1);
});

it('does not carry a foreign link password into a cold room resume', async () => {
    env.NEXT_PUBLIC_WS_URL = '';
    env.NEXT_PUBLIC_API_URL = '/api';
    search = 'roomId=5678&password=foreign-password&name=Living+Room';
    youtube().setRoom(room);
    saveRoomResume(room.id, proof);
    const socket = await mount();
    expect(socket.url).toBe(`ws://${window.location.host}/ws`);
    socket.open();
    expect(socket.requests).toMatchObject([{ type: 'reJoinRoom', roomId: room.id }]);
    expect(socket.requests[0]).not.toHaveProperty('password');
});

it.each([
    { layout: 'remote', failure: { type: 'errorWithCode', code: ErrorCode.RESUME_DENIED } },
    { layout: 'player', failure: { type: 'errorWithCode', code: ErrorCode.ROOM_LOCKED } },
    { layout: 'player', failure: { type: 'roomNotFound' } },
] satisfies { layout: 'remote' | 'player'; failure: ServerMessage }[])(
    'stops automatic admission after $failure in $layout layout',
    async ({ layout, failure }) => {
        youtube().setLayoutMode(layout);
        youtube().setRoom(room);
        saveRoomResume(room.id, proof);
        const socket = await mount();
        socket.open();
        socket.receive(
            failure.type === 'errorWithCode'
                ? { ...failure, requestId: socket.requests[0].id }
                : failure,
        );
        act(() => window.dispatchEvent(new Event('focus')));
        expect(youtube()).toMatchObject({ room: null, tvSuppressAutoCreate: layout === 'player' });
        expect(socket.requests).toMatchObject([{ type: 'reJoinRoom' }]);
        if (layout === 'remote') expect(readRoomResume(room.id)).toBeUndefined();
    },
);
