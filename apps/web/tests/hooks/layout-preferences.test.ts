// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useLayoutChunkPrefetch } from '@/hooks/use-layout-chunk-prefetch';
import { useLayoutModeChange, type LayoutModeChoice } from '@/hooks/use-layout-mode-change';
import { useEffectiveLayoutMode } from '@/hooks/use-viewport-layout';
import { TV_MIN_WIDTH_PX } from '@/lib/layout-mode';
import { useYouTubeStore } from '@/store/youtubeStore';

const prefetch = vi.hoisted(() => ({
    prefetchLayoutChunksForMode: vi.fn(),
    prefetchRemoteShell: vi.fn(),
    prefetchPlayerColumn: vi.fn(),
}));
vi.mock('@/lib/layout-chunk-prefetch', () => prefetch);

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    useYouTubeStore.getState().enableAutoLayoutMode();
});

afterEach(() => {
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('defers the automatic mode until a viewport can be measured during hydration', () => {
    function Probe() {
        const layout = useEffectiveLayoutMode();
        return layout.needsLayoutBootstrap ? 'awaiting viewport' : layout.effectiveLayoutMode;
    }
    expect(renderToString(createElement(Probe))).toBe('awaiting viewport');
});

it('prefetches near the TV breakpoint and updates automatic layout after resize', () => {
    let width = TV_MIN_WIDTH_PX - 65;
    vi.spyOn(window, 'innerWidth', 'get').mockImplementation(() => width);
    const container = document.createElement('div');
    const root = createRoot(container);
    function Probe() {
        useLayoutChunkPrefetch();
        return useEffectiveLayoutMode().effectiveLayoutMode;
    }

    try {
        act(() => root.render(createElement(Probe)));
        expect(container.textContent).toBe('remote');
        expect(prefetch.prefetchPlayerColumn).not.toHaveBeenCalled();
        width = TV_MIN_WIDTH_PX - 64;
        act(() => window.dispatchEvent(new Event('resize')));
        expect(prefetch.prefetchPlayerColumn).toHaveBeenCalledOnce();
        width = TV_MIN_WIDTH_PX;
        act(() => window.dispatchEvent(new Event('resize')));
        expect(container.textContent).toBe('player');
        expect(useYouTubeStore.getState()).toMatchObject({
            layoutMode: 'player',
            layoutModeSource: 'auto',
        });
        expect(prefetch.prefetchRemoteShell).toHaveBeenCalledOnce();
    } finally {
        act(() => root.unmount());
    }
});

it('prefetches both chunks for a restored manual split layout, not for URL or single-pane choices', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(0);
    const root = createRoot(document.createElement('div'));
    function Probe() {
        useLayoutChunkPrefetch();
        return null;
    }
    try {
        useYouTubeStore.setState({ layoutMode: 'both', layoutModeSource: 'url' });
        act(() => root.render(createElement(Probe)));
        expect(prefetch.prefetchLayoutChunksForMode).not.toHaveBeenCalled();
        expect(prefetch.prefetchPlayerColumn).not.toHaveBeenCalled();
        act(() => useYouTubeStore.setState({ layoutMode: 'remote', layoutModeSource: 'user' }));
        expect(prefetch.prefetchLayoutChunksForMode).not.toHaveBeenCalled();
        act(() => useYouTubeStore.setState({ layoutMode: 'both', layoutModeSource: 'user' }));
        expect(prefetch.prefetchLayoutChunksForMode).toHaveBeenCalledExactlyOnceWith('both');
    } finally {
        act(() => root.unmount());
    }
});

it('switches tabs and prefetches only the newly selected manual layout', () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    const choices: LayoutModeChoice[] = ['auto', 'remote', 'player', 'both'];
    function Probe() {
        const { changeLayoutMode, selectedChoice } = useLayoutModeChange();
        return choices.map((choice) =>
            createElement(
                'button',
                {
                    key: choice,
                    'aria-pressed': choice === selectedChoice,
                    onClick: () => changeLayoutMode(choice),
                },
                choice,
            ),
        );
    }

    try {
        act(() => root.render(createElement(Probe)));
        const buttons = container.querySelectorAll('button');
        act(() => buttons[2].click());
        expect(useYouTubeStore.getState()).toMatchObject({
            currentTab: 'queue',
            layoutMode: 'player',
            layoutModeSource: 'user',
        });
        expect(prefetch.prefetchPlayerColumn).toHaveBeenCalledOnce();
        expect(prefetch.prefetchRemoteShell).not.toHaveBeenCalled();
        act(() => buttons[2].click());
        expect(prefetch.prefetchPlayerColumn).toHaveBeenCalledOnce();
        act(() => buttons[1].click());
        expect(useYouTubeStore.getState()).toMatchObject({
            currentTab: 'search',
            layoutMode: 'remote',
        });
        expect(prefetch.prefetchRemoteShell).toHaveBeenCalledOnce();
        act(() => buttons[3].click());
        expect(prefetch.prefetchLayoutChunksForMode).toHaveBeenCalledExactlyOnceWith('both');
        expect(container.querySelector('[aria-pressed=true]')?.textContent).toBe('both');
        act(() => buttons[0].click());
        expect(container.querySelector('[aria-pressed=true]')?.textContent).toBe('auto');
        expect(useYouTubeStore.getState()).toMatchObject({
            currentTab: 'search',
            layoutModeSource: 'auto',
        });
    } finally {
        act(() => root.unmount());
    }
});
