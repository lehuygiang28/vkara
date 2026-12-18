// @vitest-environment happy-dom
import { act, createElement as h } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    IDLE_SOUND_STORAGE_KEY,
    readIdleSoundChoice,
    resetIdleSoundForTests,
    useIdleSound,
} from '@/components/player/idle-background/idle-sound';

const key = 'vkara:idleBgMuted';
let container: HTMLDivElement;
let root: Root | undefined;
let stored: Map<string, string>;
const getItem = vi.fn((name: string) => stored.get(name) ?? null);
const setItem = vi.fn((name: string, value: string) => { stored.set(name, value); });

function Toggle({ roomDefaultMuted }: { roomDefaultMuted?: boolean }) {
    const { muted, toggle } = useIdleSound(roomDefaultMuted);
    return h('button', { 'aria-pressed': muted, onClick: toggle });
}

function render(count = 1, roomDefaultMuted?: boolean) {
    root ??= createRoot(container);
    act(() => root?.render(Array.from({ length: count }, (_, index) => h(Toggle, { key: index, roomDefaultMuted }))));
}

function unmount() {
    act(() => root?.unmount());
    root = undefined;
}

function mutedStates() {
    return Array.from(container.querySelectorAll('button'), (button) => button.getAttribute('aria-pressed'));
}

function toggle() {
    act(() => container.querySelector('button')?.click());
}

beforeEach(() => {
    stored = new Map();
    getItem.mockClear();
    setItem.mockClear();
    vi.stubGlobal('localStorage', { getItem, setItem });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    resetIdleSoundForTests();
    container = document.createElement('div');
    document.body.append(container);
});

afterEach(() => {
    unmount();
    container.remove();
    resetIdleSoundForTests();
    vi.unstubAllGlobals();
});

describe('idle sound preference', () => {
    it('defaults to muted on a first visit', () => {
        expect(IDLE_SOUND_STORAGE_KEY).toBe(key);
        expect(readIdleSoundChoice()).toBeNull();
        render();
        expect(mutedStates()).toEqual(['true']);
        expect(setItem).not.toHaveBeenCalled();
    });

    it.each([
        ['0', true, 'false'],
        ['1', false, 'true'],
    ] as const)('prefers device choice %s to room default %s', (value, roomDefault, effectiveMuted) => {
        stored.set(key, value);
        render(1, roomDefault);
        expect(mutedStates()).toEqual([effectiveMuted]);
    });

    it('follows live room defaults until a toggle saves the opposite of the effective state', () => {
        render(1, false);
        expect(mutedStates()).toEqual(['false']);
        render(1, true);
        expect(mutedStates()).toEqual(['true']);
        render(1, false);
        expect(mutedStates()).toEqual(['false']);
        expect(setItem).not.toHaveBeenCalled();

        toggle();
        expect(setItem).toHaveBeenCalledExactlyOnceWith(key, '1');
        render(1, true);
        render(1, false);
        expect(mutedStates()).toEqual(['true']);
    });

    it('toggles all subscribers and persists both values across fresh mounts', () => {
        render(2);
        toggle();
        expect(mutedStates()).toEqual(['false', 'false']);
        expect(setItem).toHaveBeenLastCalledWith(key, '0');

        unmount();
        resetIdleSoundForTests();
        render();
        expect(mutedStates()).toEqual(['false']);
        toggle();
        expect(mutedStates()).toEqual(['true']);
        expect(setItem).toHaveBeenLastCalledWith(key, '1');

        unmount();
        resetIdleSoundForTests();
        render();
        expect(mutedStates()).toEqual(['true']);
    });

    it('renders muted on the server and restores the client preference after hydration', () => {
        stored.set(key, '0');
        const onRecoverableError = vi.fn();
        container.innerHTML = renderToString(h(Toggle));
        expect(mutedStates()).toEqual(['true']);
        expect(getItem).not.toHaveBeenCalled();
        act(() => { root = hydrateRoot(container, h(Toggle), { onRecoverableError }); });
        expect(onRecoverableError).not.toHaveBeenCalled();
        expect(mutedStates()).toEqual(['false']);
    });

    it('loads the client preference once and shares the snapshot between subscribers', () => {
        stored.set(key, '0');
        render(2);
        render(3);
        expect(mutedStates()).toEqual(['false', 'false', 'false']);
        expect(getItem).toHaveBeenCalledExactlyOnceWith(key);
    });

    it.each([['0', 'unmuted'], ['1', 'muted'], ['garbage', null]] as const)('reads %s as device choice %s', (value, choice) => {
        stored.set(key, value);
        expect(readIdleSoundChoice()).toBe(choice);
        expect(getItem).toHaveBeenCalledWith(key);
    });

    it('uses the room default for a garbage device choice', () => {
        stored.set(key, 'garbage');
        render();
        expect(mutedStates()).toEqual(['true']);
        render(1, false);
        expect(mutedStates()).toEqual(['false']);
    });

    it('falls back to muted when reading throws', () => {
        getItem.mockImplementationOnce(() => { throw new Error('Storage unavailable'); });
        expect(readIdleSoundChoice()).toBeNull();
        getItem.mockImplementationOnce(() => { throw new Error('Storage unavailable'); });
        render();
        expect(mutedStates()).toEqual(['true']);
        render(1, false);
        expect(mutedStates()).toEqual(['false']);
    });

    it('does not throw on a failed write and keeps the new state in memory', () => {
        render(2);
        setItem.mockImplementationOnce(() => { throw new Error('Storage unavailable'); });
        expect(toggle).not.toThrow();
        expect(setItem).toHaveBeenCalledExactlyOnceWith(key, '0');
        expect(stored.has(key)).toBe(false);
        expect(mutedStates()).toEqual(['false', 'false']);
        render(3);
        expect(mutedStates()).toEqual(['false', 'false', 'false']);
    });

    it('returns no choice without accessing storage when there is no window', () => {
        stored.set(key, '0');
        vi.stubGlobal('window', undefined);
        expect(readIdleSoundChoice()).toBeNull();
        expect(getItem).not.toHaveBeenCalled();
    });

    it('updates subscribers on storage changes to this key only', () => {
        render(2);
        const sync = (name: string, newValue: string | null) => {
            if (newValue === null) stored.delete(name);
            else stored.set(name, newValue);
            act(() => { window.dispatchEvent(new StorageEvent('storage', { key: name, newValue })); });
        };
        sync('other', '0');
        expect(mutedStates()).toEqual(['true', 'true']);
        sync(key, '0');
        expect(mutedStates()).toEqual(['false', 'false']);
        sync(key, null);
        expect(mutedStates()).toEqual(['true', 'true']);
        expect(setItem).not.toHaveBeenCalled();
    });
});
