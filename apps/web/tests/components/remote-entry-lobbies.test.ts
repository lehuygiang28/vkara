// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { destroy, init, setFocus } from '@noriginmedia/norigin-spatial-navigation-core';
import type { ConnectionStatus, RawClientMessage } from '@vkara/room';
import { parseUrlCommands } from '@vkara/url-commands';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { RemoteJoinLobby } from '@/components/pages/youtube/RemoteJoinLobby';
import { TvPlayerQrZone } from '@/components/pages/youtube/TvPlayerQrZone';
import { TvRoomLobby } from '@/components/pages/youtube/TvRoomLobby';
import { TV_FOCUS_KEYS } from '@/lib/tv-spatial-nav';
import { useRoomSettingsStore } from '@/store/roomSettingsStore';
import { useUrlCommandStore } from '@/store/urlCommandStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const send = vi.fn<(message: RawClientMessage) => void>();
const translate = (key: string) => key;
let connectionStatus: ConnectionStatus;
let params: URLSearchParams;
let container: HTMLElement;
let root: Root;

vi.mock('next/navigation', () => ({ useSearchParams: () => params }));
vi.mock('@/locales/client', () => ({ useScopedI18n: () => translate, useI18n: () => translate }));
vi.mock('@/providers/websocket-provider', () => ({
    useWebSocket: () => ({ connectionStatus, ensureConnectedAndSend: send }),
}));
vi.mock('@/components/language-switcher', () => ({ LanguageSwitcher: () => null }));
vi.mock('@/components/qr-scanner', () => ({
    QRScanner: ({ onScan }: { onScan: (text: string) => void }) =>
        h(
            'button',
            { onClick: () => onScan('https://example.com/en?roomId=0987&password=qr%2Bpass') },
            'Scan invite',
        ),
}));
vi.mock('react-qrcode-logo', () => ({
    QRCode: ({ value }: { value: string }) =>
        h('output', { 'aria-label': 'Encoded invite' }, value),
}));

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    send.mockClear();
    connectionStatus = 'OPEN';
    params = new URLSearchParams();
    init({});
    container = document.body.appendChild(document.createElement('main'));
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    destroy();
    useRoomSettingsStore.setState(useRoomSettingsStore.getInitialState());
    useUrlCommandStore.setState(useUrlCommandStore.getInitialState());
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    vi.unstubAllGlobals();
});

function button(label: string) {
    const match = [...container.querySelectorAll('button')].find(
        (element) => element.textContent === label || element.getAttribute('aria-label') === label,
    );
    if (!match) throw new Error(`Missing button: ${label}`);
    return match;
}

function enterText(id: string, value: string) {
    const input = container.querySelector<HTMLInputElement>(`#${id}`);
    if (!input) throw new Error(`Missing input: ${id}`);
    act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
            input,
            value,
        );
        input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
}

function pressRemoteEnter(focusKey: string) {
    act(() => {
        setFocus(focusKey);
        window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 13 }));
        window.dispatchEvent(new KeyboardEvent('keyup', { keyCode: 13 }));
    });
}

it.each([
    { source: 'URL', search: 'roomId=0421&password=invite%2Bpass', saved: null },
    { source: 'saved command', search: 'roomId=5577', saved: 'roomId=0421&password=invite%2Bpass' },
])('joins with the $source invite after the socket opens', ({ search, saved }) => {
    params = new URLSearchParams(search);
    if (saved) useUrlCommandStore.getState().setSnapshot(parseUrlCommands(saved));
    connectionStatus = 'CONNECTING';
    act(() => root.render(h(RemoteJoinLobby)));

    expect(container.querySelector<HTMLInputElement>('#lobby-join-room-id')?.value).toBe('0421');
    expect(container.querySelector<HTMLInputElement>('#lobby-join-room-password')?.value).toBe(
        'invite+pass',
    );
    expect(container.querySelector('#lobby-create-room-password')).toBeNull();
    expect(button('joinButton').disabled).toBe(true);
    act(() => button('joinButton').click());
    expect(send).not.toHaveBeenCalled();

    connectionStatus = 'OPEN';
    act(() => root.render(h(RemoteJoinLobby)));
    act(() => button('joinButton').click());
    expect(send.mock.calls).toEqual([
        [
            {
                type: 'joinRoom',
                roomId: '0421',
                password: 'invite+pass',
                isTvClient: false,
            },
        ],
    ]);
});

it('scans an invite, creates rooms with optional passwords, and opens the cabinet', () => {
    params = new URLSearchParams('roomId=xyz');
    const render = () => act(() => root.render(h(RemoteJoinLobby, { allowCreateRoom: true })));
    connectionStatus = 'CLOSED';
    render();
    expect(button('createRoom').disabled).toBe(true);
    act(() => button('createRoom').click());
    expect(send).not.toHaveBeenCalled();

    connectionStatus = 'OPEN';
    render();
    expect(button('joinButton').disabled).toBe(true);

    act(() => button('Scan invite').click());
    expect(container.querySelector<HTMLInputElement>('#lobby-join-room-id')?.value).toBe('0987');
    expect(container.querySelector<HTMLInputElement>('#lobby-join-room-password')?.value).toBe(
        'qr+pass',
    );

    enterText('lobby-create-room-password', '  host password  ');
    act(() => button('createRoom').click());
    enterText('lobby-create-room-password', '   ');
    act(() => button('createRoom').click());
    act(() => button('openCabinet').click());

    expect(send.mock.calls).toEqual([
        [{ type: 'joinRoom', roomId: '0987', password: 'qr+pass', isTvClient: false }],
        [{ type: 'createRoom', password: 'host password' }],
        [{ type: 'createRoom', password: undefined }],
    ]);
    expect(useYouTubeStore.getState().currentTab).toBe('cabinet');
});

it.each([false, true])('joins, creates and opens TV settings (spatial: %s)', (spatial) => {
    const openSettings = vi.fn();
    const render = () =>
        act(() =>
            root.render(
                h(TvRoomLobby, { spatial, compact: spatial, onOpenSettingsAction: openSettings }),
            ),
        );
    const activate = (label: string, focusKey: string) => {
        if (spatial) pressRemoteEnter(focusKey);
        else act(() => button(label).click());
    };

    connectionStatus = 'CLOSED';
    useRoomSettingsStore.setState({ roomPassword: '  tv host  ' });
    render();
    expect(button('createButton').disabled).toBe(true);
    expect(button('joinButton').disabled).toBe(true);

    connectionStatus = 'OPEN';
    render();
    enterText('tv-lobby-room-id', '002');
    expect(button('joinButton').disabled).toBe(true);
    activate('joinButton', TV_FOCUS_KEYS.lobbyJoin);
    expect(send).not.toHaveBeenCalled();

    enterText('tv-lobby-room-id', '0025');
    enterText('tv-lobby-room-password', 'guest');
    activate('joinButton', TV_FOCUS_KEYS.lobbyJoin);
    activate('createButton', TV_FOCUS_KEYS.lobbyCreate);
    activate('openSettings', TV_FOCUS_KEYS.lobbySettings);

    expect(send.mock.calls).toEqual([
        [{ type: 'joinRoom', roomId: '0025', password: 'guest', isTvClient: false }],
        [{ type: 'createRoom', password: 'tv host' }],
    ]);
    expect(openSettings).toHaveBeenCalledOnce();
    act(() => root.render(h(TvRoomLobby, { spatial })));
    expect(container.textContent).not.toContain('openSettings');
});

it('shows a localized QR invite in the compact idle view and falls back to the room code', () => {
    const openSettings = vi.fn();
    const props = {
        roomId: '0421',
        roomPassword: '  sing & play  ',
        locale: 'vi' as const,
        isIdle: true,
        compact: true,
        disableLayoutMorph: true,
        onOpenSettingsAction: openSettings,
    };
    act(() => root.render(h(TvPlayerQrZone, { ...props, showQR: true })));

    const invite = new URL(container.querySelector('output')?.textContent ?? '');
    expect(invite.origin).toBe(window.location.origin);
    expect(invite.pathname).toBe('/');
    expect(Object.fromEntries(invite.searchParams)).toEqual({
        roomId: '0421',
        password: 'sing & play',
    });
    expect(container.querySelector('h1')?.textContent).toBe('tvEmptyTitleBoth');
    expect(container.textContent).toContain('tvIdleBothInvite');
    expect(container.querySelector('ol')).toBeNull();
    act(() => button('tvEmptyQrAria').click());
    expect(openSettings).toHaveBeenCalledOnce();

    act(() =>
        root.render(
            h(TvPlayerQrZone, {
                ...props,
                compact: false,
                showQR: false,
                spatialFocusKey: 'idle-qr',
            }),
        ),
    );
    expect(container.querySelector('output')).toBeNull();
    expect(
        [...container.querySelectorAll('div')].some((element) => element.textContent === '0421'),
    ).toBe(true);
    expect(container.textContent).toContain('tvRoomCode: 0421');
    expect([...container.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
        '1tvEmptyStep1',
        '2tvEmptyStep2',
        '3tvEmptyStep3',
    ]);
    pressRemoteEnter('idle-qr');
    expect(openSettings).toHaveBeenCalledTimes(2);
});

it('keeps the unlocked invite accessible during playback and opens settings on Enter or click', () => {
    const openSettings = vi.fn();
    act(() =>
        root.render(
            h(TvPlayerQrZone, {
                roomId: '7710',
                roomPassword: '  ',
                locale: 'en',
                showQR: true,
                isIdle: false,
                forceCornerVisible: true,
                onOpenSettingsAction: openSettings,
            }),
        ),
    );

    expect(container.querySelector('h1')).toBeNull();
    const invite = new URL(container.querySelector('output')?.textContent ?? '');
    expect(invite.pathname + invite.search).toBe('/en?roomId=7710');
    const control = container.querySelector<HTMLElement>(
        '[role="button"][aria-label="tvRoomCode 7710. settings"]',
    );
    if (!control) throw new Error('Missing playback invite control');
    expect(control.tabIndex).toBe(0);
    act(() =>
        control.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })),
    );
    expect(openSettings).not.toHaveBeenCalled();
    act(() => control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(openSettings).toHaveBeenCalledOnce();
    act(() => control.click());
    expect(openSettings).toHaveBeenCalledTimes(2);
});
