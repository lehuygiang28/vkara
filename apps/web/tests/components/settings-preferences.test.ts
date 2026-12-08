// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ThemeProvider } from 'next-themes';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppearanceSettingsInline } from '@/components/settings/appearance-settings-inline';
import { SearchHistorySettingsRow } from '@/components/settings/search-history-settings-row';
import { VoiceSearchSettingsRow } from '@/components/settings/voice-search-settings-row';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useAppSettingsStore } from '@/store/appSettingsStore';
import { usePersonalizationStore } from '@/store/personalizationStore';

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
    useAppSettingsStore.getState().setUseWhisperVoiceSearch(false);
    usePersonalizationStore.getState().clearPersonalization();
    root = createRoot(document.body.appendChild(document.createElement('main')));
});

afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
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

function whisperSwitch() {
    const control = document.querySelector<HTMLButtonElement>('button[role=switch]');
    if (!control) throw new Error('Missing Whisper switch');
    return control;
}

it.each([
    { failure: 'offline', respond: () => Promise.reject(new TypeError('offline')) },
    { failure: 'HTTP error', respond: async () => new Response('', { status: 503 }) },
    { failure: 'invalid JSON', respond: async () => new Response('not JSON') },
    { failure: 'unavailable', respond: async () => Response.json({ whisperAvailable: false }) },
])('does not offer Whisper when the status check is $failure', async ({ respond }) => {
    fetchStatus.mockImplementation(respond);
    await act(async () => root.render(h(VoiceSearchSettingsRow)));
    expect(fetchStatus).toHaveBeenCalledWith('/api/speech/status');
    expect(document.querySelector('[role=switch]')).toBeNull();
});

it('waits for the status check before allowing a choice between browser and Whisper recognition', async () => {
    vi.stubGlobal('SpeechRecognition', class {});
    const response = Promise.withResolvers<Response>();
    fetchStatus.mockReturnValue(response.promise);
    act(() => root.render(h(VoiceSearchSettingsRow)));
    expect(document.querySelector('[role=switch]')).toBeNull();

    await act(async () => response.resolve(Response.json({ whisperAvailable: true })));
    expect(whisperSwitch().getAttribute('aria-checked')).toBe('false');
    act(() => whisperSwitch().click());
    expect(whisperSwitch().getAttribute('aria-checked')).toBe('true');
    expect(useAppSettingsStore.getState().useWhisperVoiceSearch).toBe(true);
    act(() => whisperSwitch().click());
    expect(useAppSettingsStore.getState().useWhisperVoiceSearch).toBe(false);
});

it('shows Whisper as always on when the browser has no alternative', async () => {
    fetchStatus.mockResolvedValue(Response.json({ whisperAvailable: true }));
    await act(async () => root.render(h(VoiceSearchSettingsRow)));

    expect(whisperSwitch().getAttribute('aria-checked')).toBe('true');
    expect(whisperSwitch().disabled).toBe(true);
    act(() => whisperSwitch().click());
    expect(useAppSettingsStore.getState().useWhisperVoiceSearch).toBe(false);
});
