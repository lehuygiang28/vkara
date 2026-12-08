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
            onClick: () =>
                isRoomSessionReady && youtube().room
                    ? ensureConnectedAndSend({ type: 'leaveRoom' })
                    : ensureConnectedAndSend({ type: 'joinRoom', roomId: room.id }),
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

it('rejoins a cold remote client from stored resume proof without a room snapshot', async () => {
    saveRoomResume(room.id, proof);
    const socket = await mount();
    socket.open();
    expect(socket.requests).toMatchObject([
        { type: 'reJoinRoom', roomId: room.id, resume: { token: proof.token } },
    ]);
});

it('drops a cold remote room that has no resume proof', async () => {
    youtube().setRoom(room);
    const socket = await mount();
    socket.open();
    expect(youtube()).toMatchObject({ room: null, tvSuppressAutoCreate: false });
    expect(socket.requests).toEqual([]);
});

it('recovers a cold TV snapshot without resume proof and retries on a replacement socket', async () => {
    youtube().setLayoutMode('player');
    youtube().setRoom(room);
    const first = await mount();
    first.open();
    const recovery = {
        type: 'createRoom',
        isTvClient: true,
        preferredRoomId: room.id,
        restore: { volume: 28, currentTime: 17 },
    };
    expect(first.requests).toMatchObject([recovery]);
    expect(youtube().tvSuppressAutoCreate).toBe(false);
    expect(document.body.textContent).toBe('OPEN:false');

    act(() => first.close());
    act(() => vi.advanceTimersByTime(800));
    const second = sockets[1];
    second.open();
    expect(second.requests).toMatchObject([recovery]);
});

it.each(['remote', 'player'] as const)(
    'handles owner resume proof after explicit leave in %s layout',
    async (layout) => {
        youtube().setLayoutMode(layout);
        youtube().setRoom(room);
        saveRoomResume(room.id, proof);
        const socket = await mount();
        socket.open();
        socket.receive({
            type: 'roomJoined',
            requestId: socket.requests[0].id,
            room,
            yourId: 'socket',
            yourParticipantId: proof.participantId,
        });
        act(() => document.querySelector('button')?.click());
        const leave = socket.requests.at(-1);
        expect(leave).toMatchObject({ type: 'leaveRoom' });
        socket.receive({ type: 'leftRoom', requestId: leave?.id, roomId: room.id });

        expect(readRoomResume(room.id)).toBeUndefined();
    },
);

it('does not rejoin a remote owner after explicit leave and remount', async () => {
    youtube().setLayoutMode('remote');
    youtube().setRoom(room);
    saveRoomResume(room.id, proof);
    const socket = await mount();
    socket.open();
    socket.receive({
        type: 'roomJoined',
        requestId: socket.requests[0].id,
        room,
        yourId: 'socket',
        yourParticipantId: proof.participantId,
    });
    act(() => document.querySelector('button')?.click());
    const leave = socket.requests.at(-1);
    socket.receive({ type: 'leftRoom', requestId: leave?.id, roomId: room.id });

    act(() => root.unmount());
    sockets.length = 0;
    useWebSocketStore.setState(useWebSocketStore.getInitialState());
    youtube().setLayoutMode('remote');
    youtube().setRoom(null);
    root = createRoot(document.body.appendChild(document.createElement('main')));
    const next = await mount();
    next.open();

    expect(readRoomResume(room.id)).toBeUndefined();
    expect(next.requests.filter((message) => message.type === 'reJoinRoom')).toEqual([]);
});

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

it('recovers the orphaned TV room code after the server denies its stored proof', async () => {
    pathname = '/tv';
    saveRoomResume(room.id, proof);
    const socket = await mount();
    socket.open();
    expect(socket.requests).toMatchObject([
        { type: 'reJoinRoom', roomId: room.id, resume: { token: proof.token } },
    ]);
    socket.receive({
        type: 'errorWithCode',
        code: ErrorCode.RESUME_DENIED,
        requestId: socket.requests[0].id,
    });
    act(() => window.dispatchEvent(new Event('focus')));
    expect(socket.requests).toHaveLength(2);
    expect(socket.requests[1]).toMatchObject({
        type: 'createRoom',
        isTvClient: true,
        preferredRoomId: room.id,
        restore: { videoQueue: [], playingNow: null },
    });
    expect(socket.requests[1]).not.toHaveProperty('password');
    expect(readRoomResume(room.id)).toBeUndefined();
});

it('recovers the TV room code from an unreadable orphaned credential', async () => {
    pathname = '/tv';
    localStorage.setItem(`vkara-room-resume:${room.id}`, '{');
    const socket = await mount();
    socket.open();
    expect(socket.requests).toMatchObject([
        { type: 'createRoom', preferredRoomId: room.id, isTvClient: true, restore: { videoQueue: [] } },
    ]);
    expect(localStorage.getItem(`vkara-room-resume:${room.id}`)).toBeNull();
});

it('prefers a TV invite over orphan recovery without falling back after resume denial', async () => {
    pathname = '/tv';
    search = `roomId=${room.id}`;
    saveRoomResume(room.id, proof);
    saveRoomResume('5678', proof);
    const socket = await mount();
    socket.open();
    expect(socket.requests).toMatchObject([{ type: 'reJoinRoom', roomId: room.id }]);
    socket.receive({
        type: 'errorWithCode',
        code: ErrorCode.RESUME_DENIED,
        requestId: socket.requests[0].id,
    });
    act(() => window.dispatchEvent(new Event('focus')));
    expect(youtube()).toMatchObject({ room: null, tvSuppressAutoCreate: true });
    expect(socket.requests.map(({ type }) => type)).toEqual(['reJoinRoom']);
    expect(readRoomResume('5678')).toEqual(proof);
    act(() => document.querySelector('button')?.click());
    expect(socket.requests.map(({ type }) => type)).toEqual(['reJoinRoom', 'joinRoom']);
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
