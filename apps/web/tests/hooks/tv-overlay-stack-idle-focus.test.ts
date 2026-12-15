// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useTvOverlayStack } from '@/hooks/use-tv-overlay-stack';
import { TV_FOCUS_KEYS } from '@/lib/tv-spatial-nav';

const nav = vi.hoisted(() => ({ current: '', seeded: [] as string[] }));

vi.mock('@noriginmedia/norigin-spatial-navigation-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@noriginmedia/norigin-spatial-navigation-core')>()),
    getCurrentFocusKey: () => nav.current,
}));

vi.mock('@/lib/tv-spatial-nav', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/tv-spatial-nav')>()),
    seedTvFocus: (key: string) => {
        nav.seeded.push(key);
    },
}));

vi.mock('@/hooks/use-player-action', () => ({
    usePlayerAction: () => ({
        handlePlayerPlay: vi.fn(),
        handlePlayerPause: vi.fn(),
        handleReplayVideo: vi.fn(),
        handlePlayNextVideo: vi.fn(),
        handleSeekRelative: vi.fn(),
    }),
}));

type Options = Parameters<typeof useTvOverlayStack>[0];

let container: HTMLDivElement;
let root: Root;

function Harness({ options }: { options: Options }) {
    useTvOverlayStack(options);
    return null;
}

function mount(options: Options) {
    act(() => root.render(h(Harness, { options })));
}

function press(key: string) {
    act(() => {
        window.dispatchEvent(
            new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
        );
    });
}

const idle = { controlsEnabled: false, idleFocusKey: TV_FOCUS_KEYS.idleQr };

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    nav.current = '';
    nav.seeded = [];
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});

describe('useTvOverlayStack idle focus seeding', () => {
    it('re-seeds the idle QR when focus is lost', () => {
        mount(idle);
        nav.current = '';
        press('ArrowDown');
        expect(nav.seeded).toEqual([TV_FOCUS_KEYS.idleQr]);
    });

    it('re-seeds the idle QR when focus is on an unrelated leaf', () => {
        mount(idle);
        nav.current = 'TV_SOMETHING_ELSE';
        press('ArrowRight');
        expect(nav.seeded).toEqual([TV_FOCUS_KEYS.idleQr]);
    });

    it('does not re-seed while the idle QR already has focus, so arrows can leave it', () => {
        mount(idle);
        nav.current = TV_FOCUS_KEYS.idleQr;
        press('ArrowDown');
        expect(nav.seeded).toEqual([]);
    });

    it('does not re-seed while the idle sound toggle has focus', () => {
        mount(idle);
        nav.current = 'TV_IDLE_SOUND_TOGGLE';
        press('ArrowUp');
        expect(nav.seeded).toEqual([]);
    });

    it('ignores non-navigation keys', () => {
        mount(idle);
        nav.current = '';
        press('a');
        expect(nav.seeded).toEqual([]);
    });
});

describe('useTvOverlayStack existing overlays are unchanged', () => {
    it('does not seed anything in the lobby (no idle focus key)', () => {
        mount({ controlsEnabled: false });
        for (const current of ['', TV_FOCUS_KEYS.idleQr, 'TV_IDLE_SOUND_TOGGLE']) {
            nav.current = current;
            press('ArrowDown');
        }
        expect(nav.seeded).toEqual([]);
    });

    it('seeds play/pause when a reveal key shows hidden player controls', () => {
        mount({ controlsEnabled: true, idleFocusKey: TV_FOCUS_KEYS.idleQr });
        nav.current = 'TV_IDLE_SOUND_TOGGLE';
        press('ArrowDown');
        expect(nav.seeded).toEqual([TV_FOCUS_KEYS.ctrlPlayPause]);
    });

    it('lets spatial nav handle arrows while player controls are visible', () => {
        mount({ controlsEnabled: true });
        press('ArrowDown');
        nav.seeded = [];
        nav.current = TV_FOCUS_KEYS.ctrlPlayPause;
        press('ArrowRight');
        expect(nav.seeded).toEqual([]);
    });
});
