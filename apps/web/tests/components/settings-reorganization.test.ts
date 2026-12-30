// @vitest-environment happy-dom
import { ok } from 'node:assert/strict';
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RoomSettings } from '@/components/pages/youtube/RoomSettings';
import {
    resetSettingsSectionOpenForTests,
    SETTINGS_SECTION_STORAGE_KEYS,
} from '@/components/settings/settings-section-open';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useYouTubeStore } from '@/store/youtubeStore';
import { createTestPersistedRoom } from '../../../../packages/room/tests/fixtures/room';

const send = vi.fn(() => 'request');
let sttAvailable = false;
let experiments = false;
let searchHistory: string[] = [];
vi.mock('@/providers/websocket-provider', () => ({
    useWebSocket: () => ({ ensureConnectedAndSend: send, connectionStatus: 'OPEN' }),
}));
vi.mock('@/hooks/use-join-room', () => ({ useJoinRoom: () => ({ joinRoomId: '', joinRoomPassword: '' }) }));
vi.mock('@/locales/client', () => ({
    useI18n: () => (key: string) => key,
    useScopedI18n: () => (key: string) => key,
    useCurrentLocale: () => 'en',
}));
vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }));
vi.mock('@/lib/mint-join-token-from-ws', () => ({ mintJoinTokenFromWs: async () => undefined }));
vi.mock('react-qrcode-logo', () => ({ QRCode: () => null }));
vi.mock('@/hooks/use-stt-available', () => ({
    useSttAvailable: () => ({ checked: true, sttAvailable }),
}));
vi.mock('@/lib/experiments', () => ({
    useExperimentsEnabled: () => experiments,
    isExperimentsEnabled: () => experiments,
}));
vi.mock('@/store/personalizationStore', () => ({
    usePersonalizationStore: (select: (s: unknown) => unknown) =>
        select({ searchHistory, clearSearchHistory: vi.fn() }),
}));
vi.mock('next-themes', () => ({ useTheme: () => ({ theme: 'system', setTheme: vi.fn() }) }));
vi.mock('@/hooks/use-change-locale', () => ({ useChangeLocale: () => vi.fn() }));
vi.mock('@/hooks/use-layout-mode-change', () => ({
    useLayoutModeChange: () => ({ selectedChoice: 'auto', changeLayoutMode: vi.fn() }),
}));
vi.mock('@/hooks/use-viewport-layout', () => ({
    useEffectiveLayoutMode: () => ({ effectiveLayoutMode: 'remote' }),
}));
vi.mock('@/components/pages/youtube/remote-chrome', () => ({ RemoteScrollInsetSpacer: () => null }));

const room = createTestPersistedRoom({
    hostDeviceId: 'host',
    participants: {
        host: {
            deviceId: 'host',
            displayName: 'Phone',
            role: 'host',
            joinedAt: 0,
            lastSeen: 0,
            connectionIds: ['socket'],
            isTvConnection: false,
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
    sttAvailable = false;
    experiments = false;
    searchHistory = [];
    window.localStorage.clear();
    resetSettingsSectionOpenForTests();
    useYouTubeStore.setState({ room, participantId: 'host' });
    container = document.body.appendChild(document.createElement('main'));
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

async function render() {
    await act(async () => root.render(h(TooltipProvider, null, h(RoomSettings))));
}

async function remount() {
    act(() => root.unmount());
    root = createRoot(container);
    await render();
}

function visibleSectionTitles() {
    return [...container.querySelectorAll('section')]
        .filter((section) => !section.hidden)
        .map((section) => section.querySelector('h2')?.textContent);
}

function toggle(title: string) {
    const button = [...container.querySelectorAll<HTMLButtonElement>('h2 button')].find(
        (el) => el.textContent === title,
    );
    ok(button, `Missing section toggle: ${title}`);
    return button;
}

function contentOf(title: string) {
    const id = toggle(title).getAttribute('aria-controls');
    const content = id ? document.getElementById(id) : null;
    ok(content, `Missing section content: ${title}`);
    return content;
}

function textOrder(scope: Element, labels: string[]) {
    const text = scope.textContent ?? '';
    return labels.map((label) => text.indexOf(label));
}

describe('settings order', () => {
    it('puts everyday room and device settings first and the advanced sections last for a host', async () => {
        await render();
        expect(visibleSectionTitles()).toEqual(['room', 'thisDevice', 'idleBackgroundTitle', 'advanced']);
    });

    it('omits the host-only idle background section for a guest', async () => {
        useYouTubeStore.setState({ participantId: 'guest' });
        await render();
        expect(visibleSectionTitles()).toEqual(['room', 'thisDevice', 'advanced']);
        expect(container.textContent).not.toContain('idleBackgroundEnabled');
    });

    it('orders the room settings by how often they are used', async () => {
        await render();
        const roomSection = container.querySelector('section');
        ok(roomSection);
        const positions = textOrder(roomSection, [
            'roomId',
            'invite',
            'shareableUrl',
            'participants',
            'showQRInPlayer',
            'lockRoom',
            'leaveRoom',
        ]);
        expect(positions.every((position) => position >= 0)).toBe(true);
        expect([...positions].sort((a, b) => a - b)).toEqual(positions);
        expect(roomSection.textContent).not.toContain('copyAgentInstructions');
    });

    it('keeps the device essentials in their own section and moves technical rows to Advanced', async () => {
        sttAvailable = true;
        experiments = true;
        searchHistory = ['duet'];
        await render();
        const device = [...container.querySelectorAll('section')].find(
            (section) => section.querySelector('h2')?.textContent === 'thisDevice',
        );
        ok(device);
        expect(device.querySelector('#selectLayoutMode')).not.toBeNull();
        expect(device.textContent).toContain('title');
        expect(device.textContent).not.toMatch(/useServerStt|clearAll|videoProvider/);
        const advanced = contentOf('advanced').textContent ?? '';
        const positions = textOrder(contentOf('advanced'), [
            'copyAgentInstructions',
            'useServerStt',
            'clearAll',
            'videoProvider',
        ]);
        expect(positions.every((position) => position >= 0)).toBe(true);
        expect([...positions].sort((a, b) => a - b)).toEqual(positions);
        expect(advanced).toContain('sectionTitle');
    });
});

describe('collapsible sections', () => {
    it('collapses the advanced sections by default and keeps their settings mounted', async () => {
        await render();
        for (const title of ['idleBackgroundTitle', 'advanced']) {
            expect(toggle(title).getAttribute('aria-expanded')).toBe('false');
            expect(contentOf(title).hidden).toBe(true);
        }
        expect(contentOf('idleBackgroundTitle').querySelector('[role=switch]')).not.toBeNull();
    });

    it('opens and closes a section and persists each state under its own vkara key', async () => {
        await render();
        act(() => toggle('advanced').click());
        expect(toggle('advanced').getAttribute('aria-expanded')).toBe('true');
        expect(contentOf('advanced').hidden).toBe(false);
        expect(window.localStorage.getItem(SETTINGS_SECTION_STORAGE_KEYS.advanced)).toBe('1');
        expect(window.localStorage.getItem(SETTINGS_SECTION_STORAGE_KEYS.idleBackground)).toBeNull();

        resetSettingsSectionOpenForTests();
        await remount();
        expect(toggle('advanced').getAttribute('aria-expanded')).toBe('true');
        expect(toggle('idleBackgroundTitle').getAttribute('aria-expanded')).toBe('false');

        act(() => toggle('advanced').click());
        act(() => toggle('idleBackgroundTitle').click());
        expect(window.localStorage.getItem(SETTINGS_SECTION_STORAGE_KEYS.advanced)).toBe('0');
        expect(window.localStorage.getItem(SETTINGS_SECTION_STORAGE_KEYS.idleBackground)).toBe('1');
        resetSettingsSectionOpenForTests();
        await remount();
        expect(contentOf('advanced').hidden).toBe(true);
        expect(contentOf('idleBackgroundTitle').hidden).toBe(false);
    });

    it('still toggles for the session when localStorage throws', async () => {
        const storage = Object.getPrototypeOf(window.localStorage) as Storage;
        vi.spyOn(storage, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });
        vi.spyOn(storage, 'setItem').mockImplementation(() => {
            throw new Error('denied');
        });
        await render();
        expect(toggle('advanced').getAttribute('aria-expanded')).toBe('false');
        act(() => toggle('advanced').click());
        expect(toggle('advanced').getAttribute('aria-expanded')).toBe('true');
        expect(contentOf('advanced').hidden).toBe(false);
    });

    it('hides the Advanced section when it has nothing to show', async () => {
        useYouTubeStore.setState({ room: null });
        await render();
        expect(visibleSectionTitles()).toEqual(['room', 'thisDevice']);
    });

    it('leaves setting behaviour unchanged inside a collapsed section', async () => {
        await render();
        const shuffle = [...contentOf('idleBackgroundTitle').querySelectorAll('label')].find(
            (label) => label.textContent === 'idleBackgroundShuffle',
        )?.control;
        ok(shuffle instanceof HTMLElement);
        act(() => toggle('idleBackgroundTitle').click());
        act(() => shuffle.click());
        expect(send).toHaveBeenCalledExactlyOnceWith({
            type: 'setIdleBackgroundSettings',
            settings: { shuffle: false },
        });
    });
});
