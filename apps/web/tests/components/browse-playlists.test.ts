// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CuratedRemoteOverlays } from '@/components/curated-playlists/curated-remote-overlays';
import { CuratedPlaylistsPanel } from '@/components/curated-playlists/curated-playlists-panel';
import { useCuratedStore } from '@/store/curatedStore';

const importPlaylist = vi.fn();
const setCurrentTab = vi.fn();
const catalogs = vi.fn();
const details = vi.fn();
vi.mock('@/hooks/use-player-action', () => ({ usePlayerAction: () => ({ handleImportPlaylist: importPlaylist }) }));
vi.mock('@/store/youtubeStore', () => ({ useYouTubeStore: (select: (s: { setCurrentTab: typeof setCurrentTab }) => unknown) => select({ setCurrentTab }) }));
vi.mock('@/hooks/use-curated-catalogs', () => ({ useCuratedCatalogs: () => catalogs() }));
vi.mock('@/services/youtube-api', () => ({ fetchPlaylistDetails: (...args: unknown[]) => details(...args) }));
vi.mock('@/locales/client', () => ({ useScopedI18n: () => (key: string) => key, useI18n: () => (key: string) => key }));

let root: Root;
beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    catalogs.mockReturnValue([]);
    useCuratedStore.setState(useCuratedStore.getInitialState());
    root = createRoot(document.body.appendChild(document.createElement('main')));
});
afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
});


const listId = 'PL1234567890123456';
const catalog = { id: 'music', playlists: [`https://www.youtube.com/playlist?list=${listId}`] };
const playlist = { playlist: { title: 'Night drive', videoCount: 0 }, videos: [] };
const button = (name: string) => Array.from(document.querySelectorAll('button')).find(b => b.textContent === name || b.getAttribute('aria-label') === name)!;

it('restores the quick picks after a failed preview and imports the selected list on a second visit', async () => {
    catalogs.mockReturnValue([catalog]);
    details.mockResolvedValue(playlist).mockResolvedValueOnce(playlist).mockRejectedValueOnce(new Error('offline'));
    useCuratedStore.getState().setImportPlaylistPanelOpen(true);
    await act(async () => root.render(h(CuratedRemoteOverlays)));
    await act(async () => button('Night drive').click());
    expect(document.body.textContent).toContain('previewLoadError');
    await act(async () => { document.querySelector<HTMLButtonElement>('header button')!.click(); });
    expect(document.body.textContent).toContain('importQuickPick');
    expect(importPlaylist).not.toHaveBeenCalled();
    await act(async () => button('Night drive').click());
    expect(document.querySelector('[role=dialog]')?.getAttribute('aria-label')).toBe('Night drive');
    act(() => button('addAll').click());
    expect(importPlaylist.mock.calls).toEqual([[listId]]);
    expect(document.querySelector('[role=dialog]')).toBeNull();
});

it('keeps unavailable browse tiles identifiable and opens the selected catalog entry', async () => {
    catalogs.mockReturnValue([catalog]);
    details.mockRejectedValue(new Error('offline'));
    await act(async () => root.render(h(CuratedPlaylistsPanel)));
    expect(document.body.textContent).toContain('sectionHint');
    act(() => button('cardLoadError').click());
    expect(useCuratedStore.getState().activeListId).toBe(listId);
});

it('keeps invalid input in the dialog and sends only the corrected playlist to the queue', () => {
    useCuratedStore.getState().setImportPlaylistPanelOpen(true);
    act(() => root.render(h(CuratedRemoteOverlays)));
    const input = document.querySelector('input')!;
    const submit = Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'importFromUrl')!;
    const type = (value: string) => act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(submit.disabled).toBe(true);
    act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(document.querySelector('[role=alert]')?.textContent).toBe('importPlaylistPlaceholder');
    type('https://example.org/');
    act(() => submit.click());
    expect(document.querySelector('[role=alert]')?.textContent).toBe('invalidPlaylistUrl');
    expect(importPlaylist).not.toHaveBeenCalled();
    const url = 'https://www.youtube.com/playlist?list=PL1234567890123456';
    type(` ${url} `);
    expect(document.querySelector('[role=alert]')).toBeNull();
    act(() => submit.click());
    expect(importPlaylist.mock.calls).toEqual([[url]]);
    expect(document.querySelector('[role=dialog]')).toBeNull();
    expect(setCurrentTab).toHaveBeenCalledWith('queue');
});
