// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { destroy, getCurrentFocusKey, init, setFocus } from '@noriginmedia/norigin-spatial-navigation-core';
import { expect, it, vi } from 'vitest';
import { TvLobby } from '@/components/pages/tv/tv-lobby';
import { TV_FOCUS_KEYS as keys } from '@/lib/tv-spatial-nav';
import { useRoomSettingsStore } from '@/store/roomSettingsStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const socket = { connectionStatus: 'CLOSED', ensureConnectedAndSend: vi.fn() };
vi.mock('@/providers/websocket-provider', () => ({ useWebSocket: () => socket }));
vi.mock('@/locales/client', () => ({ useScopedI18n: () => (key: string) => key }));

it('cycles a room code with the remote, then joins or creates with the correct credentials', () => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    init({});
    const root = createRoot(document.body.appendChild(document.createElement('main')));
    function press(keyCode: number) {
        act(() => {
            for (const type of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(type, { keyCode }));
        });
    }
    try {
        useRoomSettingsStore.setState({ joinRoomId: '', roomPassword: ' host ', joinRoomPassword: 'guest' });
        useYouTubeStore.setState({ tvLobbyBanner: { title: 'Disconnected', description: 'Try again' } });
        act(() => root.render(h(TvLobby)));
        expect(document.querySelector('[role=alert]')?.textContent).toContain('Disconnected');
        act(() => setFocus(keys.lobbyCodeDigit(0)));
        press(40);
        press(38);
        for (let i = 1; i < 4; i++) {
            press(i % 2 ? 39 : 13);
            expect(getCurrentFocusKey()).toBe(keys.lobbyCodeDigit(i));
            press(38);
        }
        expect(document.querySelector('[aria-label="Room code"]')?.textContent).toBe('0111');
        press(13);
        expect(getCurrentFocusKey()).toBe(keys.lobbyPassword);
        press(13);
        expect(document.activeElement).toBe(document.querySelector('input[type=password]'));
        expect(socket.ensureConnectedAndSend).not.toHaveBeenCalled();
        socket.connectionStatus = 'OPEN';
        act(() => root.render(h(TvLobby)));
        act(() => setFocus(keys.lobbyJoin));
        press(37);
        expect(getCurrentFocusKey()).toBe(keys.lobbyPassword);
        press(37);
        expect(getCurrentFocusKey()).toBe(keys.lobbyCodeDigit(3));
        press(39);
        expect(getCurrentFocusKey()).toBe(keys.lobbyPassword);
        act(() => setFocus(keys.lobbyJoin));
        press(13);
        expect(socket.ensureConnectedAndSend).toHaveBeenLastCalledWith({ type: 'joinRoom', roomId: '0111', password: 'guest', isTvClient: false });
        expect(document.querySelector('[role=alert]')).toBeNull();
        press(38);
        expect(getCurrentFocusKey()).toBe(keys.lobbyCreate);
        press(13);
        expect(socket.ensureConnectedAndSend).toHaveBeenLastCalledWith({ type: 'createRoom', password: 'host', isTvClient: true });
        press(40);
        expect(getCurrentFocusKey()).toBe(keys.lobbyCodeDigit(0));
        press(39);
        press(37);
        expect(getCurrentFocusKey()).toBe(keys.lobbyCodeDigit(0));
        press(37);
        expect(getCurrentFocusKey()).toBe(keys.lobbyCreate);
        press(37);
        act(() => setFocus(keys.lobbyPassword));
        press(40);
        act(() => setFocus(keys.lobbyJoin));
        press(39);
        act(() => useRoomSettingsStore.setState({ roomPassword: ' ' }));
        act(() => setFocus(keys.lobbyCreate));
        press(13);
        expect(socket.ensureConnectedAndSend).toHaveBeenLastCalledWith({ type: 'createRoom', password: undefined, isTvClient: true });
    } finally {
        act(() => root.unmount());
        destroy();
        document.body.replaceChildren();
        useRoomSettingsStore.setState(useRoomSettingsStore.getInitialState());
        useYouTubeStore.setState(useYouTubeStore.getInitialState());
        vi.unstubAllGlobals();
    }
});
