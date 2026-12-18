// @vitest-environment happy-dom
import React, { act, createElement as h, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { AdvancedSettingsSections } from '@/components/settings/advanced-settings-section';
import { DeviceSettingsSection } from '@/components/settings/device-settings-section';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useAppSettingsStore } from '@/store/appSettingsStore';

const search = { clearSearchResultsForProviderSwitch: vi.fn(), performSearch: vi.fn(), searchQuery: '  duet  ' };
const clearHistory = vi.fn(), setTheme = vi.fn();
let experiments: boolean, available: boolean, dark: boolean;
vi.mock('@/store/searchStore', () => ({ useSearchStore: { getState: () => search } }));
vi.mock('@/store/personalizationStore', () => ({ usePersonalizationStore: (select: (s: unknown) => unknown) => select({ searchHistory: ['duet'], clearSearchHistory: clearHistory }) }));
vi.mock('@/lib/experiments', () => ({ useExperimentsEnabled: () => experiments, isExperimentsEnabled: () => experiments }));
vi.mock('@/hooks/use-whisper-available', () => ({ useWhisperAvailable: () => ({ checked: true, whisperAvailable: available }) }));
vi.mock('next-themes', () => ({ useTheme: () => ({ theme: 'system', resolvedTheme: dark ? 'dark' : 'light', setTheme }) }));
vi.mock('@/providers/websocket-provider', () => ({ useWebSocket: () => ({ ensureConnectedAndSend: vi.fn(), connectionStatus: 'OPEN' }) }));
vi.mock('@/hooks/use-change-locale', () => ({ useChangeLocale: () => vi.fn() }));
vi.mock('@/hooks/use-layout-mode-change', () => ({ useLayoutModeChange: () => ({ selectedChoice: 'auto', changeLayoutMode: vi.fn() }) }));
vi.mock('@/locales/client', () => ({ useI18n: () => (k: string) => k, useScopedI18n: () => (k: string) => k, useCurrentLocale: () => 'en' }));
let root: Root;
beforeEach(() => {
    vi.stubGlobal('React', React); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks(); experiments = available = true; dark = false; search.searchQuery = '  duet  ';
    useAppSettingsStore.setState({ videoProvider: 'youtube', useWhisperVoiceSearch: false });
    root = createRoot(document.body.appendChild(document.createElement('main')));
});
afterEach(() => { act(() => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });
function render() { act(() => root.render(h(TooltipProvider, null, h(Fragment, null, h(DeviceSettingsSection), h(AdvancedSettingsSections))))); }
function click(label: string) {
    const el = [...document.querySelectorAll('button')].find(b => b.textContent === label || b.getAttribute('aria-label') === label);
    if (!el) throw new Error(`Missing button ${label}`); act(() => el.click()); return el;
}
it('changes providers, reruns a nonblank query, and leaves the selected provider alone', () => {
    render(); click('providerYoutube'); expect(search.clearSearchResultsForProviderSwitch).not.toHaveBeenCalled();
    expect(click('providerTiktok').getAttribute('aria-checked')).toBe('true'); expect(search.performSearch).toHaveBeenCalledWith('duet');
    dark = true; search.searchQuery = ' '; render(); click('providerYoutube');
    expect(search.clearSearchResultsForProviderSwitch).toHaveBeenCalledTimes(2); expect(search.performSearch).toHaveBeenCalledOnce();
});
it('hides unsupported features, enables voice search when available, and confirms clearing history', () => {
    vi.stubGlobal('SpeechRecognition', class {});
    experiments = available = false; render(); expect(document.querySelector('[aria-label=videoProviderGroup]')).toBeNull(); expect(document.querySelector('[role=switch]')).toBeNull();
    available = true; render(); act(() => document.querySelector<HTMLElement>('[role=switch]')?.click());
    expect(useAppSettingsStore.getState().useWhisperVoiceSearch).toBe(true);
    click('clearAll'); click('cancel'); expect(clearHistory).not.toHaveBeenCalled();
    click('clearAll'); click('confirm'); expect(clearHistory).toHaveBeenCalledOnce();
    click('dark'); expect(setTheme).toHaveBeenCalledWith('dark');
});
