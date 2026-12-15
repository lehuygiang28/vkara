// @vitest-environment happy-dom
import { ok } from 'node:assert/strict';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useShallow } from 'zustand/react/shallow';

import { useIdleBackground, useIdleOverlayAutoHide, type IdleSource } from '@/components/player/idle-background';
import { selectIdleBackgroundSettings } from '@/components/player/idle-background/use-idle-background';
import { loadIdleSource } from '@/components/player/idle-background/idle-source-client';
import { IDLE_SOUND_STORAGE_KEY, resetIdleSoundForTests } from '@/components/player/idle-background/idle-sound';
import { useYouTubeStore } from '@/store/youtubeStore';
import { createTestPersistedRoom } from '../../../../../../packages/room/tests/fixtures/room';

vi.mock('@/components/player/idle-background/idle-source-client', () => ({
    loadIdleSource: vi.fn(),
}));

const loadSource = vi.mocked(loadIdleSource);
const playlist = { type: 'playlist', listId: 'PLRifuE5ieefo' } satisfies IdleSource;
const videos = { type: 'videos', videoIds: ['dQw4w9WgXcQ'] } satisfies IdleSource;

function Host({ idle }: { idle: boolean }) {
    const settings = useYouTubeStore(useShallow(selectIdleBackgroundSettings));
    const background = useIdleBackground(idle, settings);
    const { hidden } = useIdleOverlayAutoHide(background.playing, background.timeoutMs);
    renders++;
    return h('div', { 'data-playing': background.playing, 'data-hidden': hidden },
        h('button', {
            'aria-pressed': background.active,
            value: JSON.stringify(background.source),
            onClick: background.onFailure,
        }),
        h('button', { 'data-report-playing': '', onClick: background.onPlaying }),
        h('button', { 'data-sound': '', 'aria-pressed': !background.muted, onClick: background.toggleMuted }),
    );
}

let container: HTMLDivElement;
let root: Root;
let renders: number;
const room = createTestPersistedRoom();

function updateRoom(patch: Partial<typeof room>) {
    act(() => useYouTubeStore.setState({ room: { ...room, ...patch } }));
}

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    loadSource.mockReset().mockResolvedValue(null);
    resetIdleSoundForTests();
    renders = 0;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.localStorage.removeItem(IDLE_SOUND_STORAGE_KEY);
    resetIdleSoundForTests();
    useYouTubeStore.setState({ room: null });
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

async function render(idle: boolean, key = 'host') {
    await act(async () => root.render(h(Host, { idle, key })));
    const button = container.querySelector('button');
    ok(button, 'Expected the test host to render');
    return button;
}

describe('useIdleBackground', () => {
    it('does not load config until the host becomes idle', async () => {
        loadSource.mockResolvedValue(playlist);

        const button = await render(false);
        expect(button.getAttribute('aria-pressed')).toBe('false');
        expect(loadSource).not.toHaveBeenCalled();

        await render(true);
        expect(loadSource).toHaveBeenCalledOnce();
    });

    it('is inactive while idle when no source is configured', async () => {
        const button = await render(true);

        expect(button.getAttribute('aria-pressed')).toBe('false');
        expect(button.value).toBe('null');
        expect(loadSource).toHaveBeenCalledOnce();
    });

    it('activates only after a valid source has loaded and exposes the descriptor', async () => {
        const pending = Promise.withResolvers<IdleSource>();
        loadSource.mockReturnValue(pending.promise);

        const button = await render(true);
        expect(button.getAttribute('aria-pressed')).toBe('false');
        await act(async () => pending.resolve(playlist));

        expect(button.getAttribute('aria-pressed')).toBe('true');
        expect(button.value).toBe(JSON.stringify(playlist));
    });

    it('deactivates on failure and stays inactive through another idle period', async () => {
        loadSource.mockResolvedValue(playlist);

        const button = await render(true);
        const beforeFailure = button.getAttribute('aria-pressed');
        act(() => button.click());
        const afterFailure = button.getAttribute('aria-pressed');
        await render(false);
        const nextIdle = (await render(true)).getAttribute('aria-pressed');

        expect({ beforeFailure, afterFailure, nextIdle }).toEqual({
            beforeFailure: 'true',
            afterFailure: 'false',
            nextIdle: 'false',
        });
        expect(loadSource).toHaveBeenCalledOnce();
    });

    it('activates a different source when a new host loads it after the previous host fails', async () => {
        loadSource.mockResolvedValueOnce(playlist).mockResolvedValueOnce(videos);
        const button = await render(true);
        expect(button.getAttribute('aria-pressed')).toBe('true');
        act(() => button.click());
        expect(button.getAttribute('aria-pressed')).toBe('false');

        const updated = await render(true, 'new-host');

        expect(updated.getAttribute('aria-pressed')).toBe('true');
        expect(updated.value).toBe(JSON.stringify(videos));
    });

    it('only reports playing after the active player signals PLAYING and resets when idle ends', async () => {
        const pending = Promise.withResolvers<IdleSource>();
        loadSource.mockReturnValue(pending.promise);
        const playing = () => container.firstElementChild?.getAttribute('data-playing');
        const reportPlaying = () => act(() => container.querySelector<HTMLButtonElement>('[data-report-playing]')?.click());

        await render(true);
        reportPlaying();
        expect(playing()).toBe('false');
        await act(async () => pending.resolve(playlist));
        expect(playing()).toBe('false');
        reportPlaying();
        expect(playing()).toBe('true');

        await render(false);
        expect(playing()).toBe('false');
        reportPlaying();
        await render(true);
        expect(playing()).toBe('false');
        reportPlaying();
        expect(playing()).toBe('true');
    });

    it('clears playing on failure and ignores further PLAYING notifications', async () => {
        loadSource.mockResolvedValue(playlist);
        const failure = await render(true);
        const report = container.querySelector<HTMLButtonElement>('[data-report-playing]');
        const playing = () => container.firstElementChild?.getAttribute('data-playing');
        act(() => report?.click());
        expect(playing()).toBe('true');
        act(() => failure.click());
        expect(playing()).toBe('false');
        act(() => report?.click());
        expect(playing()).toBe('false');
    });

    it('exposes the persisted sound preference and writes changes through toggleMuted', async () => {
        window.localStorage.setItem(IDLE_SOUND_STORAGE_KEY, '0');
        await render(true);
        const sound = container.querySelector<HTMLButtonElement>('[data-sound]');
        expect(sound?.getAttribute('aria-pressed')).toBe('true');
        act(() => sound?.click());
        expect(sound?.getAttribute('aria-pressed')).toBe('false');
        expect(window.localStorage.getItem(IDLE_SOUND_STORAGE_KEY)).toBe('1');
    });

    it('prefers the room playlist to config and falls back when the override is removed', async () => {
        loadSource.mockResolvedValue(playlist);
        updateRoom({ idleBackground: { playlist: videos } });
        const button = await render(true);
        expect(button.value).toBe(JSON.stringify(videos));
        expect(loadSource).not.toHaveBeenCalled();
        await act(async () => updateRoom({}));
        expect(button.value).toBe(JSON.stringify(playlist));
    });

    it('ignores unrelated room updates even when they contain a fresh playlist descriptor', async () => {
        updateRoom({ idleBackground: { playlist: videos } });
        await render(true);
        const before = renders;
        updateRoom({
            currentTime: 1,
            idleBackground: { playlist: { ...videos, videoIds: [...videos.videoIds] } },
        });
        expect(renders).toBe(before);
    });

    it('turns off the source and overlay timer when disabled and waits for PLAYING on re-enable', async () => {
        vi.useFakeTimers();
        loadSource.mockResolvedValue(playlist);
        const button = await render(true);
        const screen = container.firstElementChild;
        const report = container.querySelector<HTMLButtonElement>('[data-report-playing]');
        act(() => report?.click());
        expect(screen?.getAttribute('data-playing')).toBe('true');
        updateRoom({ idleBackground: { enabled: false, playlist: videos } });
        expect(button.value).toBe('null');
        expect(button.getAttribute('aria-pressed')).toBe('false');
        act(() => vi.advanceTimersByTime(5 * 60_000));
        expect(screen?.getAttribute('data-hidden')).toBe('false');
        updateRoom({ idleBackground: { enabled: true, playlist: videos } });
        expect(button.getAttribute('aria-pressed')).toBe('true');
        expect(button.value).toBe(JSON.stringify(videos));
        expect(screen?.getAttribute('data-playing')).toBe('false');
    });

    it('restarts a playing overlay timer when the room changes the timeout', async () => {
        vi.useFakeTimers();
        loadSource.mockResolvedValue(playlist);
        updateRoom({ idleBackground: { autoHideMinutes: 1 } });
        await render(true);
        const screen = container.firstElementChild;
        act(() => container.querySelector<HTMLButtonElement>('[data-report-playing]')?.click());
        act(() => vi.advanceTimersByTime(59_999));
        updateRoom({ idleBackground: { autoHideMinutes: 2 } });
        act(() => vi.advanceTimersByTime(119_999));
        expect(screen?.getAttribute('data-hidden')).toBe('false');
        act(() => vi.advanceTimersByTime(1));
        expect(screen?.getAttribute('data-hidden')).toBe('true');
    });
});
