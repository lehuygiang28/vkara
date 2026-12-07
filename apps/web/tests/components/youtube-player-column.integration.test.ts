// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PlayerColumn } from '@/components/pages/youtube/PlayerColumn';
import type { PlayerEmbedSurfaceMemo } from '@/components/player/player-embed-surface';

const send = vi.fn();
const open = vi.fn();
const prefetch = vi.fn();
const room = { id: '1234', playingNow: { id: 'first' }, videoQueue: [], isPlaying: false };
const state = { room, setIsPlaying: (playing: boolean) => { room.isPlaying = playing; } };
let embed: React.ComponentProps<typeof PlayerEmbedSurfaceMemo>;

vi.mock('@/store/youtubeStore', () => ({ useYouTubeStore: Object.assign(
    (select: (value: typeof state) => unknown) => select(state), { getState: () => state },
) }));
vi.mock('@/providers/websocket-provider', () => ({ useWebSocket: () => ({ ensureConnectedAndSend: send }) }));
vi.mock('@/locales/client', () => ({ useCurrentLocale: () => 'en', useScopedI18n: () => (key: string) => key }));
vi.mock('@/hooks/use-publish-auto-play-candidate', () => ({ usePublishAutoPlayCandidate: () => {} }));
vi.mock('@/hooks/use-viewport-layout', () => ({ useViewportWidth: () => 1920 }));
vi.mock('@/components/player/player-embed-surface', () => ({
    PlayerEmbedSurfaceMemo: (props: typeof embed) => { embed = props; return null; },
}));

let root: Root;
function render(mode: 'both' | 'player' = 'player') {
    act(() => root.render(h(PlayerColumn, { effectiveLayoutMode: mode, isTvViewport: false,
        hasFinePointer: true, onOpenSettingsAction: open, onSettingsPrefetchAction: prefetch })));
}
beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('YT', { PlayerState: { PLAYING: 1, PAUSED: 2, ENDED: 0, CUED: 5, BUFFERING: 3 } });
    vi.clearAllMocks();
    room.isPlaying = false;
    room.playingNow = { id: 'first' };
    root = createRoot(document.body.appendChild(document.createElement('main')));
    render();
});
afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
});

it('broadcasts play and pause only when the iframe differs from the room', () => {
    function change(value: number) {
        const target = { getPlayerState: () => value } as YT.Player;
        act(() => embed.onYoutubeStateChangeAction({ target }));
    }
    change(YT.PlayerState.PAUSED);
    change(YT.PlayerState.PLAYING);
    expect(room.isPlaying).toBe(true);
    change(YT.PlayerState.PLAYING);
    change(YT.PlayerState.PAUSED);
    expect(room.isPlaying).toBe(false);
    expect(send.mock.calls.flat().filter(msg => ['play', 'pause'].includes(msg.type)))
        .toEqual([{ type: 'play' }, { type: 'pause' }]);
});

it('ignores unrelated errors and skips each unplayable track only once', () => {
    const error = (data: number) => act(() => embed.onYoutubeErrorAction({ data } as YT.OnErrorEvent));
    error(999);
    expect(send).not.toHaveBeenCalled();
    error(101);
    error(150);
    room.playingNow = { id: 'second' };
    render('both');
    error(100);
    expect(send.mock.calls).toEqual([
        [{ type: 'skipUnplayableVideo', videoId: 'first' }],
        [{ type: 'skipUnplayableVideo', videoId: 'second' }],
    ]);
});

it('prefetches settings on focus and opens them only on activation in player mode', () => {
    const button = document.querySelector('button')!;
    act(() => button.focus());
    expect(prefetch).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
    act(() => button.click());
    expect(open).toHaveBeenCalledOnce();
    render('both');
    expect(document.querySelector('button')).toBeNull();
});
