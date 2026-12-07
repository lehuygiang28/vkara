// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { usePullToRefresh, type UsePullToRefreshResult } from '@/hooks/use-pull-to-refresh';

let root: Root;
let element: HTMLElement;
let state: UsePullToRefreshResult;
const onRefresh = vi.fn<() => void | Promise<void>>();

function Probe({ isDisabled = false }: { isDisabled?: boolean }) {
    state = usePullToRefresh({ onRefresh, elementRef, isDisabled });
    return null;
}

const elementRef: { current: HTMLElement | null } = { current: null };

function touch(type: 'touchstart' | 'touchmove' | 'touchend', clientY?: number) {
    const event = new Event(type);
    Object.defineProperty(event, 'targetTouches', {
        value: clientY === undefined ? [] : [{ clientY }],
    });
    element.dispatchEvent(event);
}

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    onRefresh.mockReset();
    elementRef.current = element = document.createElement('div');
    root = createRoot(document.createElement('div'));
    act(() => root.render(createElement(Probe)));
});

afterEach(() => {
    act(() => root.unmount());
    elementRef.current = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it('shows a capped pull, refreshes once and ignores gestures while refresh is pending', async () => {
    const pending = Promise.withResolvers<void>();
    onRefresh.mockReturnValueOnce(pending.promise);
    act(() => {
        touch('touchstart', 20);
        touch('touchmove', 570);
        vi.advanceTimersToNextFrame();
    });
    expect(state).toEqual({ pullPosition: 96, isRefreshing: false });

    act(() => {
        touch('touchend');
        vi.advanceTimersToNextFrame();
    });
    expect(state).toEqual({ pullPosition: 0, isRefreshing: true });
    act(() => {
        touch('touchstart', 20);
        touch('touchmove', 570);
        touch('touchend');
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);

    await act(async () => pending.resolve());
    expect(state).toEqual({ pullPosition: 0, isRefreshing: false });
    act(() => {
        touch('touchstart', 20);
        touch('touchmove', 570);
        touch('touchend');
        vi.advanceTimersToNextFrame();
    });
    expect(onRefresh).toHaveBeenCalledTimes(2);
});

it('rejects a pull from a scrolled list, a resisted short pull and input while disabled', () => {
    element.scrollTop = 40;
    act(() => {
        touch('touchstart', 20);
        touch('touchmove', 570);
        vi.advanceTimersToNextFrame();
        touch('touchend');
    });
    expect(state.pullPosition).toBe(0);

    element.scrollTop = 0;
    act(() => {
        touch('touchstart', 20);
        touch('touchmove', 100);
        vi.advanceTimersToNextFrame();
    });
    expect(state.pullPosition).toBeGreaterThan(0);
    expect(state.pullPosition).toBeLessThan(72);
    act(() => touch('touchend'));
    expect(state.pullPosition).toBe(0);

    act(() => {
        touch('touchstart', 20);
        touch('touchmove', 570);
        vi.advanceTimersToNextFrame();
    });
    expect(state.pullPosition).toBe(96);
    act(() => root.render(createElement(Probe, { isDisabled: true })));
    act(() => {
        touch('touchstart', 20);
        touch('touchmove', 570);
        vi.advanceTimersToNextFrame();
        touch('touchend');
    });
    expect(state).toEqual({ pullPosition: 0, isRefreshing: false });
    expect(onRefresh).not.toHaveBeenCalled();
});
