// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { normalizePersistedRoom, type ServerMessage } from '@vkara/room';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import YoutubePlayerPage from '@/components/pages/youtube';
import type { PlayerColumn } from '@/components/pages/youtube/PlayerColumn';
import { useWebSocketStore } from '@/store/websocketStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const translate = (key: string) => key;
const prefetchRemoteShell = vi.fn();

vi.mock('@/locales/client', () => ({ useScopedI18n: () => translate, useI18n: () => translate }));
vi.mock('@/components/connection-status-toast', () => ({ ConnectionStatusToast: () => null }));
vi.mock('@/hooks/use-strip-room-query', () => ({ useStripRoomQueryFromUrl: () => {} }));
vi.mock('@/hooks/use-playback-position-sync', () => ({ usePlaybackPositionSync: () => {} }));
vi.mock('@/hooks/use-tiktok-hidden-play-guard', () => ({ useTikTokHiddenPlayGuard: () => {} }));
vi.mock('@/hooks/use-tiktok-photo-index-sync', () => ({ useTikTokPhotoIndexSync: () => {} }));
vi.mock('@/hooks/use-layout-chunk-prefetch', () => ({
    useLayoutChunkPrefetch: () => {},
    prefetchRemoteShell: () => prefetchRemoteShell(),
    prefetchPlayerColumn: () => {},
}));
vi.mock('@/components/pages/youtube/PlayerColumn', () => ({
    PlayerColumn: ({ onOpenSettingsAction }: React.ComponentProps<typeof PlayerColumn>) =>
        h(
            'section',
            { 'aria-label': 'Player' },
            h('button', { onClick: onOpenSettingsAction }, 'Open settings'),
        ),
}));
vi.mock('@/components/pages/youtube/RemoteShell', () => ({
    RemoteShell: () => {
        const tab = useYouTubeStore((state) => state.currentTab);
        return h('section', { 'aria-label': 'Remote' }, tab);
    },
}));

let container: HTMLElement;
let root: Root;

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    prefetchRemoteShell.mockClear();
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    useWebSocketStore.setState(useWebSocketStore.getInitialState());
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    vi.unstubAllGlobals();
});

const player = () => container.querySelector('[aria-label="Player"]');
const remote = () => container.querySelector('[aria-label="Remote"]');

async function renderPage(width: number) {
    vi.stubGlobal('innerWidth', width);
    await act(async () => root.render(h(YoutubePlayerPage)));
}

it('offers recovery choices during bootstrap, then shows the remote once the viewport is known', async () => {
    await renderPage(0);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    const recovery = container.querySelector(
        '[role="group"][aria-label="youtubePage.tvLayoutGroupLabel"]',
    );
    expect(
        [...(recovery?.querySelectorAll('button') ?? [])].map((button) => button.textContent),
    ).toEqual([
        'youtubePage.layoutAuto',
        'youtubePage.layoutRemoteShort',
        'youtubePage.tvLayoutTv',
    ]);
    expect(player()).toBeNull();
    expect(remote()).toBeNull();

    await act(async () => {
        vi.stubGlobal('innerWidth', 480);
        window.dispatchEvent(new Event('resize'));
    });
    await vi.waitFor(() => expect(remote()?.textContent).toBe('search'));
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(player()).toBeNull();
});

it('only mounts the player in split mode once the viewport fits both columns', async () => {
    useYouTubeStore.getState().setLayoutMode('both', 'user');
    await renderPage(767);
    await vi.waitFor(() => expect(remote()).not.toBeNull());
    expect(player()).toBeNull();
    expect(container.textContent).toContain('tvIdleModeHint');

    await act(async () => {
        vi.stubGlobal('innerWidth', 768);
        window.dispatchEvent(new Event('resize'));
    });
    await vi.waitFor(() => expect(player()).not.toBeNull());
    expect(remote()).not.toBeNull();
});

it('opens and dismisses player settings, then resets to search in remote-only mode', async () => {
    useYouTubeStore.getState().setLayoutMode('player', 'user');
    await renderPage(1920);
    await vi.waitFor(() => expect(player()).not.toBeNull());
    expect(remote()).toBeNull();

    const openSettings = player()?.querySelector('button');
    act(() => openSettings?.click());
    await vi.waitFor(() => expect(remote()?.textContent).toBe('settings'));
    expect(prefetchRemoteShell).toHaveBeenCalledOnce();
    expect(player()).not.toBeNull();

    const backdrop = remote()?.parentElement?.previousElementSibling;
    if (!(backdrop instanceof HTMLElement)) throw new Error('Missing settings backdrop');
    act(() => backdrop.click());
    expect(remote()).toBeNull();
    expect(player()).not.toBeNull();

    act(() => openSettings?.click());
    await vi.waitFor(() => expect(remote()?.textContent).toBe('settings'));
    act(() => useYouTubeStore.getState().setLayoutMode('remote', 'user'));
    expect(player()).toBeNull();
    expect(remote()?.textContent).toBe('search');
});

it('handles each socket message once and applies leave behavior for the current layout', async () => {
    const room = normalizePersistedRoom({ id: '0421', lastActivity: 1 });
    if (!room) throw new Error('Missing room fixture');
    const firstLeave: ServerMessage = { type: 'leftRoom', roomId: room.id };
    useYouTubeStore.setState({ room, layoutMode: 'player', layoutModeSource: 'user' });
    useWebSocketStore.setState({ lastMessage: firstLeave });
    await renderPage(1920);
    expect(useYouTubeStore.getState().room?.id).toBe('0421');

    const secondLeave: ServerMessage = { ...firstLeave };
    act(() => useWebSocketStore.setState({ lastMessage: secondLeave }));
    expect(useYouTubeStore.getState()).toMatchObject({ room: null, tvSuppressAutoCreate: true });

    act(() => useYouTubeStore.setState({ room, tvSuppressAutoCreate: false }));
    act(() => useWebSocketStore.setState({ lastMessage: secondLeave }));
    expect(useYouTubeStore.getState().room?.id).toBe('0421');

    await act(async () => useYouTubeStore.getState().setLayoutMode('remote', 'user'));
    await vi.waitFor(() => expect(remote()).not.toBeNull());
    act(() => useWebSocketStore.setState({ lastMessage: null }));
    expect(useYouTubeStore.getState().room?.id).toBe('0421');
    act(() => useWebSocketStore.setState({ lastMessage: firstLeave }));
    expect(useYouTubeStore.getState()).toMatchObject({ room: null, tvSuppressAutoCreate: false });
});
