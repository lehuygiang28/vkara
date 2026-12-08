// @vitest-environment happy-dom
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTestRoom } from '../../../../packages/room/tests/fixtures/room';
import { WebSocketProvider, useWebSocket } from '@/providers/websocket-provider';
import { useJoinRoom } from '@/hooks/use-join-room';
import { useWaitForRoomSession } from '@/hooks/use-room-session-ready';
import { useRoomSettingsStore } from '@/store/roomSettingsStore';
import { useWebSocketStore } from '@/store/websocketStore';
import { useYouTubeStore } from '@/store/youtubeStore';
import { saveRoomResume } from '@/lib/room-resume';

vi.mock('next/navigation', () => ({
    usePathname: () => '/',
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/env', () => ({ env: { NEXT_PUBLIC_WS_URL: 'wss://test.invalid' } }));
vi.mock('@/locales/client', () => ({ useScopedI18n: () => String }));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError } }));

class Socket {
    static OPEN = 1;
    static CONNECTING = 0;
    readyState = 0;
    onopen?: () => void;
    onclose?: () => void;
    onmessage?: (event: MessageEvent) => void;
    frames: { type: string; id: string }[] = [];
    constructor() {
        sockets.push(this);
    }
    open() {
        this.readyState = 1;
        this.onopen?.();
    }
    close() {
        this.readyState = 3;
        this.onclose?.();
    }
    send(data: string) {
        if (this.readyState !== Socket.OPEN) throw new Error('send on closed socket');
        this.frames.push(JSON.parse(data));
    }
    receive(message: unknown) {
        this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(message) }));
    }
}

const sockets: Socket[] = [];
const room = createTestRoom({ id: '1234', hostDeviceId: 'host' });
let root: ReturnType<typeof createRoot>;
let wait: ReturnType<typeof useWaitForRoomSession>;
function Consumer() {
    const ws = useWebSocket();
    const roomId = useYouTubeStore((s) => s.room?.id);
    wait = useWaitForRoomSession();
    return h(
        'button',
        { onClick: ws.disconnect },
        `${ws.connectionStatus}:${roomId ?? 'lobby'}:${ws.isRoomSessionReady}`,
    );
}

beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('WebSocket', Socket);
    useYouTubeStore.getState().setLayoutMode('remote');
    saveRoomResume(room.id, { token: 'saved-token', participantId: 'host', owner: true });
    useYouTubeStore.getState().setRoom(room);
    root = createRoot(document.body.appendChild(document.createElement('main')));
    await act(async () => root.render(h(WebSocketProvider, { children: h(Consumer) })));
});
afterEach(() => {
    act(() => root.unmount());
    useWebSocketStore.setState(useWebSocketStore.getInitialState());
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    useRoomSettingsStore.setState(useRoomSettingsStore.getInitialState());
    toastError.mockReset();
    localStorage.clear();
    sessionStorage.clear();
    document.body.replaceChildren();
    sockets.length = 0;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('validates manual room IDs and scans before queuing a password-bearing admission', async () => {
    function JoinProbe() {
        const { joinRoom, joinFromScan, joinRoomId } = useJoinRoom();
        return h(
            'section',
            null,
            h('button', { onClick: () => joinRoom({ roomId: 'invalid' }) }, 'manual'),
            h('button', { onClick: () => joinFromScan('not a room') }, 'invalid scan'),
            h('button', { onClick: () => joinFromScan('vkara:5678:scan-password') }, 'valid scan'),
            h('output', null, joinRoomId),
        );
    }
    await act(async () => {
        useYouTubeStore.getState().setRoom(null);
        root.render(h(WebSocketProvider, { children: h(JoinProbe) }));
    });
    const [manual, invalid, scan] = document.querySelectorAll('button');
    act(() => manual.click());
    act(() => invalid.click());
    expect(toastError).toHaveBeenCalledTimes(2);
    expect(toastError).toHaveBeenLastCalledWith(
        'invalidRoomId',
        expect.objectContaining({ id: 'invalid-room-id' }),
    );
    expect(sockets[0].frames).toEqual([]);

    act(() => scan.click());
    expect(document.querySelector('output')?.textContent).toBe('5678');
    expect(sockets[0].frames).toEqual([]);
    act(() => sockets[0].open());
    expect(sockets[0].frames.filter(({ type }) => type !== 'ping')).toEqual([
        expect.objectContaining({
            type: 'joinRoom',
            roomId: '5678',
            password: 'scan-password',
            isTvClient: false,
        }),
    ]);
});

it('resumes on a new socket only after a matching admission, and clears only the closed room', async () => {
    const [first] = sockets;
    act(() => first.open());
    const resume = {
        type: 'reJoinRoom',
        roomId: room.id,
        resume: { token: 'saved-token', participantId: 'host' },
    };
    const firstRequests = first.frames.filter((frame) => frame.type !== 'ping');
    expect(firstRequests).toMatchObject([resume]);
    const joined = {
        type: 'roomJoined',
        room,
        yourParticipantId: 'host',
        requestId: firstRequests[0].id,
    };
    act(() => first.receive(joined));
    expect(document.body.textContent).toBe('OPEN:1234:true');
    act(() => first.close());
    expect(document.body.textContent).toBe('CONNECTING:1234:false');
    act(() => {
        vi.advanceTimersByTime(400);
    });
    expect(sockets).toHaveLength(2);
    const second = sockets[1];
    act(() => second.open());
    const secondRequests = second.frames.filter((frame) => frame.type !== 'ping');
    expect(secondRequests).toMatchObject([resume]);
    act(() => second.receive(joined));
    expect(document.body.textContent).toBe('OPEN:1234:false');
    const waiting = wait();
    act(() => second.receive({ ...joined, requestId: secondRequests[0].id }));
    await vi.advanceTimersByTimeAsync(50);
    expect(await waiting).toBe(true);
    expect(document.body.textContent).toBe('OPEN:1234:true');
    act(() => second.receive({ type: 'roomClosed', roomId: '5678' }));
    expect(document.body.textContent).toBe('OPEN:1234:true');
    act(() => second.receive({ type: 'roomClosed', roomId: room.id }));
    expect(document.body.textContent).toBe('OPEN:lobby:true');
});

it('stays disconnected after an intentional close and times out session waiters', async () => {
    act(() => sockets[0].open());
    act(() => document.querySelector('button')?.click());
    expect(document.body.textContent).toBe('CLOSED:1234:false');
    expect(sockets[0].readyState).toBe(3);
    const waiting = wait(100);
    await vi.advanceTimersByTimeAsync(20000);
    expect(await waiting).toBe(false);
    expect(sockets).toHaveLength(1);
});

it('ignores background wakes and ordinary page shows, but wakes from the back-forward cache', () => {
    act(() => sockets[0].open());
    act(() => document.querySelector('button')?.click());
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('online'));
    });
    expect(sockets).toHaveLength(1);

    visibility.mockReturnValue('visible');
    const pageShow = (persisted: boolean) =>
        act(() => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted })));
    pageShow(false);
    expect(sockets).toHaveLength(1);
    pageShow(true);
    expect(sockets).toHaveLength(2);
    const second = sockets[1];
    act(() => second.open());
    const resume = second.frames.find(({ type }) => type === 'reJoinRoom');
    expect(resume).toBeDefined();
    act(() =>
        second.receive({
            type: 'roomJoined',
            room,
            requestId: resume?.id,
            yourParticipantId: 'host',
        }),
    );
    expect(document.body.textContent).toBe('OPEN:1234:true');
    pageShow(true);
    expect(sockets).toHaveLength(2);
    expect(second.frames.filter(({ type }) => type === 'reJoinRoom')).toEqual([resume]);
});
