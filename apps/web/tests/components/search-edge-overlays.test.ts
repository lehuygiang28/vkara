// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { RemotePanelOverlayProvider } from '@/components/pages/youtube/remote-panel-overlay-root';
import {
    SearchPageOverlay,
    type SearchPageOverlayProps,
} from '@/components/search/search-page-overlay';
import {
    VoiceSearchOverlay,
    type VoiceSearchOverlayProps,
} from '@/components/search/voice-search-overlay';

vi.mock('@/locales/client', () => ({ useScopedI18n: () => (key: string) => key }));

let root: Root;
let container: HTMLElement;

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.body.appendChild(document.createElement('main'));
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

function find<T extends Element>(selector: string) {
    const element = document.querySelector<T>(selector);
    if (!element) throw new Error(`Missing element: ${selector}`);
    return element;
}

function click(label: string) {
    const button = [...document.querySelectorAll('button')].find(
        (element) => (element.getAttribute('aria-label') ?? element.textContent) === label,
    );
    if (!button) throw new Error(`Missing button: ${label}`);
    act(() => button.click());
}

const input = () => find<HTMLInputElement>('[role="combobox"]');
const key = (key: string, target: EventTarget = input()) =>
    act(() =>
        target.dispatchEvent(
            new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
        ),
    );

function type(value: string) {
    act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
            input(),
            value,
        );
        input().dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
}

function searchOverlay() {
    const props: SearchPageOverlayProps = {
        open: true,
        committedQuery: '',
        isKaraoke: true,
        suggestions: [],
        isSearching: false,
        isLoadingSuggestions: false,
        onCloseAction: vi.fn(),
        onDebouncedQueryAction: vi.fn(),
        onClearSuggestionsAction: vi.fn(),
        onKaraokeChangeAction: vi.fn(),
        onSearchAction: vi.fn(),
        voiceSession: {
            isVoiceSupported: false,
            isRecording: false,
            isProcessing: false,
            voiceOverlayOpen: false,
            overlayTranscript: '',
            useWhisperEngine: false,
            startVoiceSession: vi.fn(),
            closeVoiceOverlay: vi.fn(),
            handleVoiceMicPress: vi.fn(),
        },
    };
    return {
        props,
        render(overrides: Partial<SearchPageOverlayProps> = {}) {
            act(() => root.render(h(SearchPageOverlay, { ...props, ...overrides })));
        },
    };
}

it('debounces typing and cancels pending suggestions on clear, submit, and unmount', () => {
    vi.useFakeTimers();
    const { props, render } = searchOverlay();
    const notify = props.onDebouncedQueryAction;
    render({ initialQuery: '  blues ', committedQuery: 'ignored' });
    expect(input().value).toBe('blues');
    expect(notify).toHaveBeenCalledExactlyOnceWith('blues');
    type('blue');
    type('blue moon');
    act(() => vi.advanceTimersByTime(319));
    expect(notify).toHaveBeenCalledOnce();
    act(() => vi.advanceTimersByTime(1));
    expect(notify).toHaveBeenLastCalledWith('blue moon');

    type('pending clear');
    click('clearSearch');
    expect(input().value).toBe('');
    expect(notify).toHaveBeenLastCalledWith('');
    expect(document.querySelector('[aria-label="clearSearch"]')).toBeNull();
    type('  autumn leaves  ');
    key('Enter');
    expect(input().value).toBe('autumn leaves');
    expect(props.onSearchAction).toHaveBeenCalledExactlyOnceWith('autumn leaves');
    act(() => vi.advanceTimersByTime(320));
    expect(vi.mocked(notify).mock.calls).toEqual([['blues'], ['blue moon'], ['']]);

    type('pending close');
    click('back');
    expect(props.onCloseAction).toHaveBeenCalledOnce();
    render({ open: false });
    act(() => vi.advanceTimersByTime(320));
    expect(notify).toHaveBeenCalledTimes(3);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('shows loading and empty states, then refills, removes and searches suggestions', () => {
    vi.useFakeTimers();
    const { props, render } = searchOverlay();
    render({ isLoadingSuggestions: true });
    expect(find('[role="status"]').textContent).toBe('loadingSuggestions');
    expect(input().getAttribute('aria-expanded')).toBe('false');
    render();
    expect(document.querySelector('[role="status"], [role="listbox"]')).toBeNull();

    const remove = vi.fn();
    render({
        isLoadingSuggestions: true,
        suggestions: ['Blue Moon', '  Autumn Leaves  '],
        localSuggestionQueries: ['  BLUE MOON '],
        onRemoveLocalSuggestionAction: remove,
    });
    expect(document.querySelector('[role="status"]')).toBeNull();
    expect(input().getAttribute('aria-controls')).toBe(find('[role="listbox"]').id);
    expect(input().getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelectorAll('[aria-label="deleteSearch"]')).toHaveLength(1);
    type('stale refill request');
    click('refillSearch');
    expect(input().value).toBe('Blue Moon');
    expect(props.onDebouncedQueryAction).toHaveBeenLastCalledWith('Blue Moon');
    expect(props.onSearchAction).not.toHaveBeenCalled();

    type('  blue  ');
    click('deleteSearch');
    expect(remove).toHaveBeenCalledExactlyOnceWith('Blue Moon');
    expect(props.onDebouncedQueryAction).toHaveBeenLastCalledWith('blue');
    type('stale pick request');
    click('  Autumn Leaves  ');
    expect(props.onSearchAction).toHaveBeenCalledExactlyOnceWith('Autumn Leaves');
    act(() => vi.advanceTimersByTime(320));
    expect(vi.mocked(props.onDebouncedQueryAction).mock.calls).toEqual([
        [''],
        ['Blue Moon'],
        ['blue'],
    ]);

    render({ suggestions: ['Blue Moon'], localSuggestionQueries: ['Blue Moon'] });
    expect(document.querySelector('[aria-label="deleteSearch"]')).toBeNull();
});

it('switches karaoke mode using the draft, the committed query, or no query', () => {
    vi.useFakeTimers();
    const { props, render } = searchOverlay();
    render({ isKaraoke: false });
    click('switchToKaraokeMode');
    expect(props.onKaraokeChangeAction).toHaveBeenLastCalledWith(true, undefined);
    expect(props.onCloseAction).not.toHaveBeenCalled();

    render({ initialQuery: '', committedQuery: '  saved song  ' });
    click('switchToAllMode');
    expect(props.onKaraokeChangeAction).toHaveBeenLastCalledWith(false, 'saved song');
    expect(props.onCloseAction).not.toHaveBeenCalled();
    type('  new song  ');
    click('switchToAllMode');
    expect(props.onKaraokeChangeAction).toHaveBeenLastCalledWith(false, 'new song');
    expect(props.onCloseAction).toHaveBeenCalledOnce();
    act(() => vi.advanceTimersByTime(320));
    expect(props.onDebouncedQueryAction).toHaveBeenCalledExactlyOnceWith('');
});

it('gives Escape to active voice capture and disables the mic during search', () => {
    const { props, render } = searchOverlay();
    const voiceSession = { ...props.voiceSession, isVoiceSupported: true };
    render({ committedQuery: '  saved song  ', voiceSession, isSearching: true });
    expect(input().value).toBe('saved song');
    expect(find<HTMLButtonElement>('[aria-label="voiceSearch"]').disabled).toBe(true);
    click('voiceSearch');
    expect(voiceSession.startVoiceSession).not.toHaveBeenCalled();
    render({ voiceSession });
    click('voiceSearch');
    expect(voiceSession.startVoiceSession).toHaveBeenCalledOnce();
    for (const state of ['voiceOverlayOpen', 'isRecording', 'isProcessing'] as const) {
        render({ voiceSession: { ...voiceSession, [state]: true } });
        key('Escape');
    }
    expect(voiceSession.closeVoiceOverlay).toHaveBeenCalledTimes(3);
    expect(props.onCloseAction).not.toHaveBeenCalled();
    render({ voiceSession });
    key('ArrowDown');
    expect(props.onCloseAction).not.toHaveBeenCalled();
    key('Escape');
    expect(props.onCloseAction).toHaveBeenCalledOnce();
});

it('mounts the search dialog inside a ready remote panel', () => {
    const { props } = searchOverlay();
    const render = (open: boolean) =>
        act(() =>
            root.render(
                h(RemotePanelOverlayProvider, {
                    containOverlays: true,
                    children: h(SearchPageOverlay, { ...props, open }),
                }),
            ),
        );
    render(false);
    render(true);
    expect(container.contains(find('[role="dialog"]'))).toBe(true);
    expect(document.body.style.overflow).not.toBe('hidden');
});

it('exposes recording, transcript and processing states with the right mic and dismissal actions', () => {
    const props: VoiceSearchOverlayProps = {
        open: true,
        isRecording: false,
        isProcessing: false,
        liveTranscript: '   ',
        useWhisperEngine: false,
        onCloseAction: vi.fn(),
        onMicPressAction: vi.fn(),
    };
    const render = (overrides: Partial<VoiceSearchOverlayProps> = {}) =>
        act(() => root.render(h(VoiceSearchOverlay, { ...props, ...overrides })));
    const headline = () => find('[role="dialog"] h1').textContent;
    render({ open: false });
    key('Escape', window);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(props.onCloseAction).not.toHaveBeenCalled();

    render();
    expect(headline()).toBe('voiceSpeakNow');
    expect(document.body.textContent).toContain('voiceExampleQuery');
    click('voiceStartRecording');
    render({ isRecording: true });
    expect(headline()).toBe('voiceListening');
    expect(document.body.textContent).not.toContain('voiceWhisperListening');
    render({ isRecording: true, useWhisperEngine: true });
    expect(document.body.textContent).toContain('voiceWhisperListening');
    expect(document.body.textContent).toContain('voiceTapToStopAndSearch');
    expect(find('[aria-label="voiceStopAndSearch"]').getAttribute('aria-pressed')).toBe('true');
    click('voiceStopAndSearch');
    expect(props.onMicPressAction).toHaveBeenCalledTimes(2);

    render({ isRecording: true, useWhisperEngine: true, liveTranscript: ' blue moon ' });
    expect(headline()).toBe(' blue moon ');
    expect(document.body.textContent).not.toContain('voiceWhisperListening');
    render({ liveTranscript: 'blue moon' });
    expect(document.body.textContent).not.toContain('voiceExampleQuery');
    render({ isProcessing: true, useWhisperEngine: true });
    expect(headline()).toBe('voiceProcessing');
    render({ isProcessing: true, liveTranscript: ' blue moon ' });
    expect(headline()).toBe('voiceProcessing');
    render({ isProcessing: true, useWhisperEngine: true, liveTranscript: ' blue moon ' });
    expect(headline()).toBe('blue moon');
    expect(find<HTMLButtonElement>('[aria-label="voiceProcessing"]').disabled).toBe(true);
    click('voiceProcessing');
    expect(props.onMicPressAction).toHaveBeenCalledTimes(2);

    key('Enter', window);
    expect(props.onCloseAction).not.toHaveBeenCalled();
    key('Escape', window);
    click('voiceClose');
    expect(props.onCloseAction).toHaveBeenCalledTimes(2);
    render({ open: false });
    key('Escape', window);
    expect(props.onCloseAction).toHaveBeenCalledTimes(2);
});
