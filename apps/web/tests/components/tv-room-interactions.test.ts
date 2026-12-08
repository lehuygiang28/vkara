// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { destroy, init, setFocus } from '@noriginmedia/norigin-spatial-navigation-core';
import { TV_FOCUS_KEYS as keys } from '@/lib/tv-spatial-nav';
import { TvTransportControls } from '@/components/pages/tv/tv-transport-controls';
import { TvQueuePanel } from '@/components/pages/tv/tv-queue-panel';
import { RoomLockControls } from '@/components/room/room-lock-controls';
import { useScrubberValue } from '@/hooks/use-scrubber-value';

const current = { id: 'one', title: 'First song' };
const next = { id: 'two', title: 'Second song' };
const room = () => ({ id: '1234', playingNow: current as typeof current | null, videoQueue: [current, next], isPlaying: false, locked: false, participants: { me: { role: 'host' } } });
let state = { participantId: 'me', room: room() };
const send = vi.fn();
const actions = { handlePlayerPlay: vi.fn(), handlePlayerPause: vi.fn(), handlePlayNextVideo: vi.fn(), handleReplayVideo: vi.fn(), handlePlayVideoNow: vi.fn() };
vi.mock('@/store/youtubeStore', () => ({ useYouTubeStore: (select: (s: typeof state) => unknown) => select(state) }));
vi.mock('@/hooks/use-player-action', () => ({ usePlayerAction: () => actions }));
vi.mock('@/providers/websocket-provider', () => ({ useWebSocket: () => ({ ensureConnectedAndSend: send }) }));
vi.mock('@/locales/client', () => ({ useI18n: () => (key: string) => key, useScopedI18n: () => (key: string) => key }));

let root: Root;
beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    state = { participantId: 'me', room: room() };
    vi.clearAllMocks();
    init({});
    root = createRoot(document.body.appendChild(document.createElement('main')));
});
afterEach(() => {
    act(() => root.unmount());
    destroy();
    document.body.replaceChildren();
    vi.unstubAllGlobals();
});

function press(focusKey: string, keyCode = 13) {
    act(() => {
        setFocus(focusKey);
        for (const type of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(type, { keyCode }));
    });
}

it('routes remote play, pause, replay, next, settings and down to their respective actions', () => {
    const props = { visible: true, settingsOpen: false, onRevealAction: vi.fn(), onQueueFocusAction: vi.fn(), onOpenSettingsAction: vi.fn() };
    act(() => root.render(h(TvTransportControls, props)));
    press(keys.ctrlPlayPause);
    expect(actions.handlePlayerPlay).toHaveBeenCalledTimes(1);
    state.room.isPlaying = true;
    act(() => root.render(h(TvTransportControls, props)));
    press(keys.ctrlPlayPause);
    expect(actions.handlePlayerPause).toHaveBeenCalledTimes(1);
    press(keys.ctrlReplay);
    expect(actions.handleReplayVideo).toHaveBeenCalledTimes(1);
    press(keys.ctrlNext);
    expect(actions.handlePlayNextVideo).toHaveBeenCalledTimes(1);
    press(keys.ctrlSettings);
    expect(props.onOpenSettingsAction).toHaveBeenCalledTimes(1);
    press(keys.ctrlPlayPause, 40);
    expect(props.onQueueFocusAction).toHaveBeenCalledTimes(1);
});

it('shows the current song once, plays only a different selection, and leaves the queue on Up', () => {
    const leave = vi.fn();
    const render = () => act(() => root.render(h(TvQueuePanel, { embedded: true, onLeaveQueueAction: leave })));
    render();
    expect(Array.from(document.querySelectorAll('article h3'), el => el.textContent)).toEqual([current.title, next.title]);
    press(keys.queueItem(current.id));
    expect(actions.handlePlayVideoNow).not.toHaveBeenCalled();
    press(keys.queueItem(next.id));
    expect(actions.handlePlayVideoNow).toHaveBeenCalledExactlyOnceWith(next);
    press(keys.queueItem(next.id), 38);
    expect(leave).toHaveBeenCalledOnce();
    state.room.playingNow = null;
    state.room.videoQueue = [];
    render();
    expect(document.body.textContent).toContain('queueEmpty');
});

it('lets a host lock and unlock the room, but hides the switch after losing host access', () => {
    const render = () => act(() => root.render(h(RoomLockControls)));
    render();
    const toggle = () => document.querySelector<HTMLButtonElement>('[role=switch]')!;
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    act(() => toggle().click());
    expect(send).toHaveBeenLastCalledWith({ type: 'lockRoom' });
    state.room.locked = true;
    render();
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    act(() => toggle().click());
    expect(send).toHaveBeenLastCalledWith({ type: 'unlockRoom' });
    state.room = { ...state.room, participants: { me: { role: 'guest' } } };
    render();
    expect(toggle()).toBeNull();
});

it('plays the suggested next song from the standalone queue when no songs are waiting', () => {
    Object.assign(state.room, { videoQueue: [], autoPlayNext: true, autoPlayCandidate: { forVideoId: current.id, video: next } });
    act(() => root.render(h(TvQueuePanel, {})));
    expect(document.querySelector('h2')?.textContent).toBe('queue');
    expect(document.querySelector(`[data-tv-queue-item="${next.id}"]`)?.textContent).toContain('autoPlayBadge');
    press(keys.queueItem(next.id));
    expect(actions.handlePlayVideoNow).toHaveBeenCalledExactlyOnceWith(next);
});

it('keeps the dragged value across room updates and commits once without sending a stale trailing sync', () => {
    vi.useFakeTimers();
    const sync = vi.fn(), commit = vi.fn(), begin = vi.fn(), end = vi.fn();
    function Scrubber({ value }: { value: number }) {
        const { handlers, shownValue } = useScrubberValue({ value, debounceMs: 200, onSyncAction: sync, onCommitAction: commit, onGestureBeginAction: begin, onGestureEndAction: end });
        return h('input', { type: 'range', value: shownValue, onPointerDown: handlers.onPointerDown, onPointerUp: handlers.onPointerUp, onPointerCancel: handlers.onPointerCancel, onInput: (e: React.FormEvent<HTMLInputElement>) => handlers.onValueChange([Number(e.currentTarget.value)]) });
    }
    try {
        act(() => root.render(h(Scrubber, { value: 10 })));
        const slider = document.querySelector('input')!;
        act(() => slider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
        for (const value of ['50', '75']) act(() => {
            slider.value = value;
            slider.dispatchEvent(new Event('input', { bubbles: true }));
        });
        act(() => root.render(h(Scrubber, { value: 20 })));
        expect(slider.value).toBe('75');
        for (const type of ['pointerup', 'pointercancel']) act(() => slider.dispatchEvent(new PointerEvent(type, { bubbles: true })));
        vi.advanceTimersByTime(200);
        expect(begin).toHaveBeenCalledExactlyOnceWith(10);
        expect(sync).toHaveBeenCalledExactlyOnceWith(50);
        expect(commit).toHaveBeenCalledExactlyOnceWith(75);
        expect(end).toHaveBeenCalledExactlyOnceWith(75);
        expect(slider.value).toBe('20');
    } finally {
        vi.useRealTimers();
    }
});
