// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ThemeProvider } from 'next-themes';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppearanceSettingsInline } from '@/components/settings/appearance-settings-inline';
import { LayoutModePicker } from '@/components/layout-mode-picker';
import { SearchHistorySettingsRow } from '@/components/settings/search-history-settings-row';
import { VoiceSearchSettingsRow } from '@/components/settings/voice-search-settings-row';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useAppSettingsStore } from '@/store/appSettingsStore';
import { usePersonalizationStore } from '@/store/personalizationStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const { push, refresh } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
    useRouter: () => ({ push, refresh }),
    usePathname: () => '/en/playback',
    useSearchParams: () => new URLSearchParams('room=1234&mode=remote'),
}));
vi.mock('@/locales/client', () => ({
    useI18n: () => (key: string) => key,
    useScopedI18n: () => (key: string) => key,
    useCurrentLocale: () => 'en',
}));

let root: Root;
const fetchStatus = vi.fn<typeof fetch>();

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('fetch', fetchStatus);
    vi.clearAllMocks();
    fetchStatus.mockReset();
    localStorage.clear();
    useAppSettingsStore.getState().setUseServerSttVoiceSearch(false);
    usePersonalizationStore.getState().clearPersonalization();
    root = createRoot(document.body.appendChild(document.createElement('main')));
});

afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    vi.unstubAllGlobals();
});

it('describes each layout and changes it from the keyboard-accessible picker', () => {
    act(() => root.render(h(LayoutModePicker, { tone: 'dark', labelStyle: 'short' })));
    const select = document.querySelector<HTMLElement>('[role=combobox]');
    if (!select) throw new Error('Missing layout picker');
    expect(document.querySelector('label')?.textContent).toBe('youtubePage.layout');
    expect(document.body.textContent).toContain('youtubePage.layoutAutoDesc');

    for (const [mode, description] of [
        ['remote', 'layoutRemoteDesc'], ['player', 'layoutPlayerDesc'], ['both', 'layoutBothDesc'],
    ] as const) {
        act(() => select.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
        const label = description.replace(/Desc$/, '');
        const option = Array.from(document.querySelectorAll<HTMLElement>('[role=option]')).find(
            (item) => item.textContent === `youtubePage.${label}`,
        );
        if (!option) throw new Error(`Missing ${mode} option`);
        act(() => option.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
        expect(useYouTubeStore.getState()).toMatchObject({ layoutMode: mode, layoutModeSource: 'user' });
        expect(document.body.textContent).toContain(`youtubePage.${description}`);
    }

    act(() => root.render(h(LayoutModePicker, { showLabel: false, showDescription: false })));
    expect(document.querySelector('label')).toBeNull();
    expect(document.body.textContent).not.toContain('youtubePage.layoutBothDesc');
    expect(document.querySelector('[role=combobox]')?.getAttribute('aria-label')).toBe('youtubePage.selectLayoutMode');
});

function button(name: string) {
    const control = Array.from(document.querySelectorAll('button')).find(
        (item) => (item.getAttribute('aria-label') ?? item.textContent?.trim()) === name,
    );
    if (!control) throw new Error(`Missing button: ${name}`);
    return control;
}

function click(name: string) {
    act(() => button(name).click());
}

it('keeps the icon-only theme controls named and persists the selected theme', () => {
    act(() => root.render(h(ThemeProvider, { defaultTheme: 'system' }, h(AppearanceSettingsInline))));

    expect(button('system').getAttribute('aria-pressed')).toBe('true');
    // On narrow screens the visible text is hidden and the icons are decorative.
    expect(['light', 'dark', 'system'].map((name) => button(name).getAttribute('aria-label')))
        .toEqual(['light', 'dark', 'system']);
    click('dark');
    expect(button('dark').getAttribute('aria-pressed')).toBe('true');
    expect(button('system').getAttribute('aria-pressed')).toBe('false');
    expect(localStorage.getItem('theme')).toBe('dark');
});

it('changes language without dropping the current room and mode from the URL', async () => {
    act(() => root.render(h(AppearanceSettingsInline)));

    expect(button('En').getAttribute('aria-current')).toBe('true');
    click('En');
    expect(push).not.toHaveBeenCalled();
    await act(async () => button('Vi').click());
    await vi.waitFor(() => expect(push).toHaveBeenCalledExactlyOnceWith('/playback?room=1234&mode=remote'));
    expect(refresh).toHaveBeenCalledOnce();
});

it('keeps search history on cancel and clears only that history after confirmation', () => {
    const { recordSearch, recordEngagement, getProfile } = usePersonalizationStore.getState();
    recordSearch('duet', true);
    recordEngagement({
        id: 'song', title: 'Song', duration: 120, duration_formatted: '2:00', type: 'video',
        uploadedAt: '', url: 'https://www.youtube.com/watch?v=song', views: 100,
        thumbnails: [], channels: [{ name: 'Studio', verified: false }],
    }, 'play');
    act(() => root.render(h(TooltipProvider, null, h(SearchHistorySettingsRow))));

    click('clearAll');
    click('cancel');
    expect(getProfile().searchHistory).toMatchObject([{ query: 'duet' }]);
    click('clearAll');
    click('confirm');
    expect(getProfile()).toMatchObject({
        searchHistory: [], channelScores: { studio: 3 }, recentVideos: [{ id: 'song' }],
    });
    expect(document.querySelector('button[aria-label=clearAll]')).toBeNull();
});

function serverSttSwitch() {
    const control = document.querySelector<HTMLButtonElement>('button[role=switch]');
    if (!control) throw new Error('Missing server STT switch');
    return control;
}

it.each([
    { failure: 'offline', respond: () => Promise.reject(new TypeError('offline')) },
    { failure: 'HTTP error', respond: async () => new Response('', { status: 503 }) },
    { failure: 'invalid JSON', respond: async () => new Response('not JSON') },
    { failure: 'unavailable', respond: async () => Response.json({ sttAvailable: false }) },
])('does not offer server STT when the status check is $failure', async ({ respond }) => {
    fetchStatus.mockImplementation(respond);
    await act(async () => root.render(h(VoiceSearchSettingsRow)));
    expect(fetchStatus).toHaveBeenCalledWith('/api/speech/status', { cache: 'no-store' });
    expect(document.querySelector('[role=switch]')).toBeNull();
});

it('waits for the status check before allowing a choice between browser and server recognition', async () => {
    vi.stubGlobal('SpeechRecognition', class {});
    const response = Promise.withResolvers<Response>();
    fetchStatus.mockReturnValue(response.promise);
    act(() => root.render(h(VoiceSearchSettingsRow)));
    expect(document.querySelector('[role=switch]')).toBeNull();

    await act(async () => response.resolve(Response.json({ sttAvailable: true })));
    expect(serverSttSwitch().getAttribute('aria-checked')).toBe('false');
    act(() => serverSttSwitch().click());
    expect(serverSttSwitch().getAttribute('aria-checked')).toBe('true');
    expect(useAppSettingsStore.getState().useServerSttVoiceSearch).toBe(true);
    act(() => serverSttSwitch().click());
    expect(useAppSettingsStore.getState().useServerSttVoiceSearch).toBe(false);
});

it('shows server STT as always on when the browser has no alternative', async () => {
    fetchStatus.mockResolvedValue(Response.json({ sttAvailable: true }));
    await act(async () => root.render(h(VoiceSearchSettingsRow)));

    expect(serverSttSwitch().getAttribute('aria-checked')).toBe('true');
    expect(serverSttSwitch().disabled).toBe(true);
    act(() => serverSttSwitch().click());
    expect(useAppSettingsStore.getState().useServerSttVoiceSearch).toBe(false);
});
