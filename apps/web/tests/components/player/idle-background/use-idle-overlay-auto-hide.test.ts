// @vitest-environment happy-dom
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    IDLE_OVERLAY_AUTO_HIDE_MS,
    useIdleOverlayAutoHide,
} from '@/components/player/idle-background/use-idle-overlay-auto-hide';

const localInput = ['keydown', 'pointerdown', 'pointermove', 'touchstart', 'wheel'];
const gestureEvents = ['mousedown', 'mouseup', 'click', 'touchend'];
let container: HTMLDivElement;
let root: Root | undefined;
let onClick: ReturnType<typeof vi.fn>;

function Host({ enabled, timeoutMs }: { enabled: boolean; timeoutMs?: number }) {
    const { hidden } = useIdleOverlayAutoHide(enabled, timeoutMs);
    return h('button', {
        'data-hidden': hidden,
        onClick,
        onKeyDown: (event) => {
            // happy-dom does not synthesize a keyboard click.
            if (event.key === 'Enter' && !event.defaultPrevented) event.currentTarget.click();
        },
    });
}

function render(enabled: boolean, timeoutMs?: number) {
    act(() => root?.render(h(Host, { enabled, timeoutMs })));
}

function advance(ms = IDLE_OVERLAY_AUTO_HIDE_MS) {
    act(() => vi.advanceTimersByTime(ms));
}

function hidden() {
    return container.querySelector('button')?.dataset.hidden;
}

function dispatch(type: string, target: EventTarget = window) {
    const options = { bubbles: true, cancelable: true };
    const event = type === 'keydown'
        ? new KeyboardEvent(type, { ...options, key: 'Enter' })
        : new Event(type, options);
    act(() => { target.dispatchEvent(event); });
    return event;
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    onClick = vi.fn();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root?.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe('useIdleOverlayAutoHide', () => {
    it('does not start a timer or listen for input when disabled', () => {
        const add = vi.spyOn(window, 'addEventListener');
        const addDocument = vi.spyOn(document, 'addEventListener');
        const timers = vi.getTimerCount();
        render(false);

        expect(vi.getTimerCount()).toBe(timers);
        expect(add.mock.calls.filter(([type]) => [...localInput, ...gestureEvents].includes(type))).toEqual([]);
        expect(addDocument.mock.calls.some(([type]) => type === 'visibilitychange')).toBe(false);
        advance();
        expect(hidden()).toBe('false');
    });

    it('hides at exactly five minutes', () => {
        expect(IDLE_OVERLAY_AUTO_HIDE_MS).toBe(300_000);
        render(true);
        advance(299_999);
        expect(hidden()).toBe('false');
        advance(1);
        expect(hidden()).toBe('true');
    });

    it('uses the supplied timeout when present', () => {
        render(true, 50);
        advance(49);
        expect(hidden()).toBe('false');
        advance(1);
        expect(hidden()).toBe('true');
    });

    it.each(localInput)('resets the timer on visible %s without preventing or stopping it', (type) => {
        const bubble = vi.fn();
        window.addEventListener(type, bubble, { once: true });
        render(true);
        advance(IDLE_OVERLAY_AUTO_HIDE_MS - 1);
        const button = container.querySelector('button') ?? document.body;
        const event = dispatch(type, button);
        advance(IDLE_OVERLAY_AUTO_HIDE_MS - 1);
        expect(hidden()).toBe('false');
        expect(event.defaultPrevented).toBe(false);
        expect(bubble).toHaveBeenCalledExactlyOnceWith(event);
        advance(1);
        expect(hidden()).toBe('true');
    });

    it('uses the first Enter only to reveal, blocking later capture and bubble handlers and activation', () => {
        const capture = vi.fn();
        const bubble = vi.fn();
        render(true);
        advance();
        const button = container.querySelector('button') ?? document.body;
        button.focus();
        window.addEventListener('keydown', capture, { capture: true });
        window.addEventListener('keydown', bubble);
        try {
            const first = dispatch('keydown', button);
            expect(hidden()).toBe('false');
            expect(first.defaultPrevented).toBe(true);
            expect(capture).not.toHaveBeenCalled();
            expect(bubble).not.toHaveBeenCalled();
            expect(onClick).not.toHaveBeenCalled();

            const second = dispatch('keydown', button);
            expect(second.defaultPrevented).toBe(false);
            expect(capture).toHaveBeenCalledExactlyOnceWith(second);
            expect(bubble).toHaveBeenCalledExactlyOnceWith(second);
            expect(onClick).toHaveBeenCalledOnce();
        } finally {
            window.removeEventListener('keydown', capture, true);
            window.removeEventListener('keydown', bubble);
        }
    });

    it.each(['pointerdown', 'touchstart'])('swallows %s and its follow-up gesture events through the click', (type) => {
        render(true);
        advance();
        const button = container.querySelector('button') ?? document.body;
        expect(dispatch(type, button).defaultPrevented).toBe(true);
        expect(hidden()).toBe('false');
        for (const event of ['mousedown', 'mouseup', 'touchend', 'click']) {
            expect(dispatch(event, button).defaultPrevented).toBe(true);
        }
        expect(onClick).not.toHaveBeenCalled();
        expect(dispatch('click', button).defaultPrevented).toBe(false);
        expect(onClick).toHaveBeenCalledOnce();
    });

    it('stops swallowing gesture events after the follow-up window expires', () => {
        render(true);
        advance();
        const button = container.querySelector('button') ?? document.body;
        expect(dispatch('pointerdown', button).defaultPrevented).toBe(true);
        advance(850);
        expect(dispatch('click', button).defaultPrevented).toBe(false);
        expect(onClick).toHaveBeenCalledOnce();
    });

    it.each(['pointermove', 'wheel'])('reveals on %s without cancelling it and restarts the timer', (type) => {
        render(true);
        advance();
        expect(hidden()).toBe('true');
        expect(dispatch(type).defaultPrevented).toBe(false);
        expect(hidden()).toBe('false');
        advance(IDLE_OVERLAY_AUTO_HIDE_MS - 1);
        expect(hidden()).toBe('false');
        advance(1);
        expect(hidden()).toBe('true');
    });

    it('reveals and restarts the timer when the document becomes visible', () => {
        const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
        render(true);
        advance();
        dispatch('visibilitychange', document);
        expect(hidden()).toBe('true');

        visibility.mockReturnValue('visible');
        dispatch('visibilitychange', document);
        expect(hidden()).toBe('false');
        advance(IDLE_OVERLAY_AUTO_HIDE_MS - 1);
        expect(hidden()).toBe('false');
        advance(1);
        expect(hidden()).toBe('true');
    });

    it('resets to visible when disabled and starts a fresh timer on re-entry', () => {
        render(true);
        advance();
        expect(hidden()).toBe('true');
        render(false);
        expect(hidden()).toBe('false');
        advance();
        expect(hidden()).toBe('false');
        render(true);
        advance(IDLE_OVERLAY_AUTO_HIDE_MS - 1);
        expect(hidden()).toBe('false');
        advance(1);
        expect(hidden()).toBe('true');
    });

    it.each(['disable', 'unmount'])('removes capture listeners, visibility listener, and timers on %s', (cleanup) => {
        const add = vi.spyOn(window, 'addEventListener');
        const remove = vi.spyOn(window, 'removeEventListener');
        const addDocument = vi.spyOn(document, 'addEventListener');
        const removeDocument = vi.spyOn(document, 'removeEventListener');
        const timers = vi.getTimerCount();
        render(true);
        advance();
        dispatch('pointerdown');
        if (cleanup === 'disable') render(false);
        else {
            act(() => root?.unmount());
            root = undefined;
        }

        const captures = (options: boolean | EventListenerOptions | undefined) =>
            options === true || (typeof options === 'object' && options.capture === true);
        for (const type of [...localInput, ...gestureEvents]) {
            const registration = add.mock.calls.find(([event, , options]) => event === type && captures(options));
            expect(registration, type).toBeDefined();
            expect(remove.mock.calls.some(([event, listener, options]) =>
                event === type && listener === registration?.[1] && captures(options),
            ), type).toBe(true);
        }
        const visibility = addDocument.mock.calls.find(([event]) => event === 'visibilitychange');
        expect(visibility).toBeDefined();
        expect(removeDocument.mock.calls.some(([event, listener]) =>
            event === 'visibilitychange' && listener === visibility?.[1],
        )).toBe(true);
        expect(vi.getTimerCount()).toBe(timers);
        expect(dispatch('click').defaultPrevented).toBe(false);
    });
});
