// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TooltipProvider } from '@radix-ui/react-tooltip';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VideoSearch } from '@/components/pages/youtube/VideoSearch';
import { VideoCabinet } from '@/components/pages/youtube/VideoCabinet';
import { useCabinetStore } from '@/store/cabinetStore';
import { usePersonalizationStore } from '@/store/personalizationStore';
import { useSearchStore } from '@/store/searchStore';

const api = vi.hoisted(() => ({
    searchYoutube: vi.fn(),
    getRelatedVideos: vi.fn(),
    getYoutubeSuggestions: async () => [],
}));
vi.mock('@/services/youtube-api', () => api);
vi.mock('@/hooks/use-player-action', () => ({ usePlayerAction: () => ({}) }));
vi.mock('@/hooks/use-curated-catalogs', () => ({ useCuratedCatalogs: () => [] }));
vi.mock('@/locales/client', () => {
    const translate = (key: string) => key;
    return {
        useCurrentLocale: () => 'en',
        useI18n: () => translate,
        useScopedI18n: () => translate,
    };
});

let root: Root;
beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    // Happy DOM has no layout; give the real virtualizer a visible viewport.
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(640);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(360);
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => Response.json({})),
    );
    useSearchStore.setState(useSearchStore.getInitialState());
    usePersonalizationStore.setState(usePersonalizationStore.getInitialState());
    useCabinetStore.getState().clear();
    api.searchYoutube.mockReset().mockResolvedValue({ items: [], continuation: null });
    api.getRelatedVideos.mockReset().mockResolvedValue({ items: [], continuation: null });
    root = createRoot(document.body.appendChild(document.createElement('main')));
});
afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

async function click(name: string) {
    const target = Array.from(document.querySelectorAll<HTMLElement>('button, [role=button]')).find(
        (el) =>
            el.textContent === name ||
            el.getAttribute('aria-label') === name ||
            (el.getAttribute('role') === 'button' && el.textContent?.includes(name)),
    );
    if (!target) throw new Error(`Missing ${name} in ${document.body.textContent}`);
    await act(async () => target.click());
}

it('reopens an unsuccessful search with the submitted query ready to edit', async () => {
    await act(async () => root.render(h(VideoSearch)));
    await click('browseEmptyCta');
    const input = document.querySelector('input')!;
    act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
            input,
            'lost track',
        );
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(api.searchYoutube).toHaveBeenCalledWith(
        expect.objectContaining({ query: 'lost track' }),
    );
    expect(document.body.textContent).toContain('noResultsHint');
    await click('noResultsCta');
    expect(document.querySelector('input')?.value).toBe('lost track');
});

it('saves a history-based recommendation to the library and removes it there', async () => {
    usePersonalizationStore.getState().recordSearch('night jazz', false);
    const video = { id: 'abc12345678', title: 'Moonrise', channels: [] };
    api.searchYoutube.mockResolvedValue({ items: [video], continuation: null });
    await act(async () => root.render(h(VideoSearch)));
    expect(api.searchYoutube).toHaveBeenCalledWith(
        expect.objectContaining({ query: 'night jazz', isKaraoke: false }),
    );
    expect(document.body.textContent?.match(/Moonrise/g)).toHaveLength(1);
    await click('Moonrise');
    await click('saveShort');
    await act(async () => root.render(h(TooltipProvider, { children: h(VideoCabinet) })));
    await click('Moonrise');
    await click('removeShort');
    expect(document.body.textContent).toContain('emptyHint');
    expect(document.body.textContent).not.toContain('Moonrise');
});
