// @vitest-environment happy-dom
import { ok } from 'node:assert/strict';
import React, { act, createElement as h, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ErrorCode } from '@vkara/room';
import { AdvancedSettingsSections } from '@/components/settings/advanced-settings-section';
import { RoomSettingsSection } from '@/components/settings/room-settings-section';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useWebSocketStore } from '@/store/websocketStore';
import { useYouTubeStore } from '@/store/youtubeStore';
import { createTestPersistedRoom } from '../../../../packages/room/tests/fixtures/room';

const requestId = 'idle-settings-request';
const send = vi.fn(() => requestId);
const toast = vi.fn();
vi.mock('@/providers/websocket-provider', () => ({
    useWebSocket: () => ({ ensureConnectedAndSend: send, connectionStatus: 'OPEN' }),
}));
vi.mock('@/hooks/use-join-room', () => ({ useJoinRoom: () => ({ joinRoomId: '' }) }));
vi.mock('@/locales/client', () => ({
    useI18n: () => (key: string) => key,
    useScopedI18n: () => (key: string) => key,
    useCurrentLocale: () => 'en',
}));
vi.mock('@/hooks/use-toast', () => ({ toast: (value: unknown) => toast(value) }));
vi.mock('@/hooks/use-whisper-available', () => ({ useWhisperAvailable: () => ({ checked: true, whisperAvailable: false }) }));
vi.mock('@/lib/mint-join-token-from-ws', () => ({ mintJoinTokenFromWs: async () => undefined }));
vi.mock('react-qrcode-logo', () => ({ QRCode: () => null }));

const room = createTestPersistedRoom({
    hostDeviceId: 'host',
    participants: {
        cohost: {
            deviceId: 'cohost',
            displayName: 'TV',
            role: 'host',
            joinedAt: 0,
            lastSeen: 0,
            connectionIds: [],
            isTvConnection: true,
            isAgent: false,
        },
    },
});
let root: Root;
let container: HTMLElement;

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    useYouTubeStore.setState({ room, participantId: 'host' });
    useWebSocketStore.setState({ lastMessage: null });
    container = document.body.appendChild(document.createElement('main'));
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    vi.unstubAllGlobals();
});

async function render() {
    await act(async () =>
        root.render(
            h(TooltipProvider, null, h(Fragment, null,
                h(RoomSettingsSection, { isRemoteLayout: true }),
                h(AdvancedSettingsSections),
            )),
        ),
    );
}

function control(label: string) {
    const element = [...container.querySelectorAll('label')].find(
        (el) => el.textContent === label,
    )?.control;
    ok(element, `Missing control: ${label}`);
    return element;
}

function button(label: string) {
    const element = [...container.querySelectorAll('button')].find(
        (el) => (el.getAttribute('aria-label') ?? el.textContent) === label,
    );
    ok(element, `Missing button: ${label}`);
    return element;
}

function enter(label: string, value: string) {
    const input = control(label);
    ok(input instanceof HTMLInputElement);
    act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
            input,
            value,
        );
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

it('renders no idle settings for a non-host', async () => {
    useYouTubeStore.setState({ participantId: 'guest' });
    await render();
    expect(container.textContent).not.toContain('idleBackgroundTitle');
    expect(container.querySelector('input[type=number]')).toBeNull();
});

it.each(['host', 'cohost'])('shows the current settings for %s', async (participantId) => {
    useYouTubeStore.setState({
        participantId,
        room: {
            ...room,
            idleBackground: {
                enabled: false,
                defaultMuted: false,
                playlistUrl: 'playlist',
                autoHideMinutes: 7,
            },
        },
    });
    await render();
    expect(container.textContent).toContain('idleBackgroundTitle');
    expect(control('idleBackgroundEnabled').getAttribute('aria-checked')).toBe('false');
    expect(control('idleBackgroundDefaultMuted').getAttribute('aria-checked')).toBe('false');
    expect(control('idleBackgroundPlaylistUrl')).toHaveProperty('value', 'playlist');
    expect(control('idleBackgroundAutoHideMinutes')).toHaveProperty('value', '7');
});

it('saves the URL and resets it to the server default', async () => {
    await render();
    const playlistUrl = 'https://www.youtube.com/watch_videos?video_ids=dQw4w9WgXcQ';
    enter('idleBackgroundPlaylistUrl', ` ${playlistUrl} `);
    act(() => button('idleBackgroundSavePlaylist').click());
    act(() => button('idleBackgroundUseServerDefault').click());
    expect(send.mock.calls).toEqual([
        [{ type: 'setIdleBackgroundSettings', settings: { playlistUrl } }],
        [{ type: 'setIdleBackgroundSettings', settings: { playlistUrl: null } }],
    ]);
});

it('sends boolean changes from the switches', async () => {
    await render();
    act(() => control('idleBackgroundEnabled').click());
    act(() => control('idleBackgroundDefaultMuted').click());
    expect(send.mock.calls).toEqual([
        [{ type: 'setIdleBackgroundSettings', settings: { enabled: false } }],
        [{ type: 'setIdleBackgroundSettings', settings: { defaultMuted: false } }],
    ]);
});

it('rejects out-of-range and fractional timeouts and can save or reset valid ones', async () => {
    await render();
    const save = button('idleBackgroundSaveAutoHide');
    for (const invalid of ['0', '61', '1.5', '']) {
        enter('idleBackgroundAutoHideMinutes', invalid);
        act(() => save.click());
        expect(send).not.toHaveBeenCalled();
    }
    enter('idleBackgroundAutoHideMinutes', '60');
    act(() => save.click());
    act(() => button('idleBackgroundResetAutoHide').click());
    expect(send.mock.calls).toEqual([
        [{ type: 'setIdleBackgroundSettings', settings: { autoHideMinutes: 60 } }],
        [{ type: 'setIdleBackgroundSettings', settings: { autoHideMinutes: null } }],
    ]);
});

it('shows a toast only for a server error tied to a settings request', async () => {
    await render();
    enter('idleBackgroundPlaylistUrl', 'invalid-url');
    act(() => button('idleBackgroundSavePlaylist').click());
    const error = {
        type: 'errorWithCode',
        code: ErrorCode.INVALID_MESSAGE,
        message: 'Invalid idle playlist URL',
    } as const;
    act(() => useWebSocketStore.setState({ lastMessage: { ...error, requestId: 'unrelated' } }));
    expect(toast).not.toHaveBeenCalled();
    act(() => useWebSocketStore.setState({ lastMessage: { ...error, requestId } }));
    expect(toast).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
            variant: 'destructive',
            description: error.message,
        }),
    );
});

it('shows shuffle on and start at 10 seconds by default', async () => {
    await render();
    expect(control('idleBackgroundShuffle').getAttribute('aria-checked')).toBe('true');
    expect(control('idleBackgroundStartAtSeconds')).toHaveProperty('value', '10');
});

it('shows the room shuffle and start offset', async () => {
    useYouTubeStore.setState({
        room: { ...room, idleBackground: { shuffle: false, startAtSeconds: 25 } },
    });
    await render();
    expect(control('idleBackgroundShuffle').getAttribute('aria-checked')).toBe('false');
    expect(control('idleBackgroundStartAtSeconds')).toHaveProperty('value', '25');
});

it('sends shuffle changes from the switch', async () => {
    await render();
    act(() => control('idleBackgroundShuffle').click());
    expect(send.mock.calls).toEqual([
        [{ type: 'setIdleBackgroundSettings', settings: { shuffle: false } }],
    ]);
});

it('rejects invalid start offsets and can save or reset valid ones', async () => {
    await render();
    const save = button('idleBackgroundSaveStartAt');
    for (const invalid of ['-1', '601', '1.5', '']) {
        enter('idleBackgroundStartAtSeconds', invalid);
        act(() => save.click());
        expect(send).not.toHaveBeenCalled();
    }
    enter('idleBackgroundStartAtSeconds', '0');
    act(() => save.click());
    enter('idleBackgroundStartAtSeconds', '600');
    act(() => save.click());
    act(() => button('idleBackgroundResetStartAt').click());
    expect(send.mock.calls).toEqual([
        [{ type: 'setIdleBackgroundSettings', settings: { startAtSeconds: 0 } }],
        [{ type: 'setIdleBackgroundSettings', settings: { startAtSeconds: 600 } }],
        [{ type: 'setIdleBackgroundSettings', settings: { startAtSeconds: null } }],
    ]);
});

it('hides shuffle and start offset from a non-host', async () => {
    useYouTubeStore.setState({ participantId: 'guest' });
    await render();
    expect(container.textContent).not.toContain('idleBackgroundShuffle');
    expect(container.textContent).not.toContain('idleBackgroundStartAtSeconds');
});
