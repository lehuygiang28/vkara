// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useVoiceSearch } from '@/hooks/use-voice-search';
import { useVoiceSearchSession } from '@/hooks/use-voice-search-session';
import { toast } from '@/hooks/use-toast';

vi.mock('@/hooks/use-voice-search', () => ({ useVoiceSearch: vi.fn() }));
vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }));
vi.mock('@/locales/client', () => ({ useScopedI18n: () => (key: string) => key }));

let root: Root;
let session: ReturnType<typeof useVoiceSearchSession>;
const controls = {
    isVoiceSupported: true,
    isRecording: false,
    isProcessing: false,
    useServerEngine: false,
    toggleListening: vi.fn(),
    stopListening: vi.fn(),
};
const search = vi.fn();
const clearSuggestions = vi.fn();

function Probe(props: Parameters<typeof useVoiceSearchSession>[0]) {
    session = useVoiceSearchSession(props);
    return null;
}

function render(overrides: Partial<Parameters<typeof Probe>[0]> = {}) {
    act(() =>
        root.render(
            createElement(Probe, {
                locale: 'vi',
                onSearchAction: search,
                onClearSuggestionsAction: clearSuggestions,
                ...overrides,
            }),
        ),
    );
}

function speech() {
    const call = vi.mocked(useVoiceSearch).mock.lastCall;
    if (!call) throw new Error('Voice session not mounted');
    return call[0];
}

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    Object.assign(controls, { isRecording: false, isProcessing: false, useServerEngine: false });
    vi.mocked(useVoiceSearch).mockImplementation(() => ({
        ...controls,
        isListening: controls.isRecording,
        voiceEngine: controls.useServerEngine ? 'server-stt' : 'webspeech',
        sttAvailable: true,
        webSpeechSupported: true,
        startListening: controls.toggleListening,
        serverFallbackActive: false,
    }));
    root = createRoot(document.createElement('div'));
});

afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it('shows interim speech and commits trimmed browser results only once', () => {
    render();
    expect(speech().locale).toBe('vi');
    act(() => session.handleVoiceMicPress());
    expect(session.voiceOverlayOpen).toBe(true);
    expect(controls.toggleListening).toHaveBeenCalledOnce();
    act(() => speech().onTranscriptAction?.('  tinh ', false));
    expect(session.overlayTranscript).toBe('  tinh ');
    expect(search).not.toHaveBeenCalled();
    act(() => speech().onTranscriptAction?.('   ', true));
    expect(search).not.toHaveBeenCalled();
    act(() => {
        speech().onTranscriptAction?.('  tinh ca  ', true);
        speech().onTranscriptAction?.('another result', true);
        speech().onListeningEndAction?.('tinh ca');
    });
    expect(search).toHaveBeenCalledExactlyOnceWith('tinh ca karaoke', null);
    expect(clearSuggestions).toHaveBeenCalledOnce();
    expect(session.voiceOverlayOpen).toBe(false);
});

it('stops from the mic and falls back to the displayed interim result', () => {
    render({ onClearSuggestionsAction: undefined });
    act(() => session.startVoiceSession());
    controls.isRecording = true;
    render({ onClearSuggestionsAction: undefined });
    act(() => speech().onTranscriptAction?.('  autumn leaves ', false));
    act(() => session.handleVoiceMicPress());
    expect(controls.stopListening).toHaveBeenCalledOnce();
    expect(session.voiceOverlayOpen).toBe(true);
    act(() => speech().onListeningEndAction?.('   '));
    expect(search).toHaveBeenCalledExactlyOnceWith('autumn leaves karaoke', null);
    expect(session.overlayTranscript).toBe('');
    expect(clearSuggestions).not.toHaveBeenCalled();
});

it.each([false, true])('reports silence when capture ends (manual stop: %s)', (manualStop) => {
    render();
    act(() => session.startVoiceSession());
    if (manualStop) {
        controls.isRecording = true;
        render();
        act(() => session.handleVoiceMicPress());
    }
    act(() => speech().onListeningEndAction?.('  '));
    expect(toast).toHaveBeenCalledExactlyOnceWith({
        id: 'voice-search-error',
        title: 'voiceNoSpeech',
        variant: 'error',
    });
    expect(session.voiceOverlayOpen).toBe(false);
    expect(search).not.toHaveBeenCalled();
});

it.each([
    ['not-allowed', 'voicePermissionDenied'],
    ['service-not-allowed', 'voicePermissionDenied'],
    ['network', 'voiceNetworkError'],
    ['audio-capture', 'voiceError'],
])('clears the overlay on %s and reports %s', (error, title) => {
    render();
    act(() => session.startVoiceSession());
    act(() => speech().onTranscriptAction?.('partial', false));
    act(() => speech().onErrorAction?.(error));
    expect(toast).toHaveBeenCalledExactlyOnceWith({
        id: 'voice-search-error',
        title,
        variant: 'error',
    });
    expect(session.voiceOverlayOpen).toBe(false);
    expect(session.overlayTranscript).toBe('');
    expect(search).not.toHaveBeenCalled();
});

it.each(['close', 'suspend'])(
    'discards the browser capture on %s and can search in a new session',
    (cancel) => {
        render();
        act(() => session.startVoiceSession());
        act(() => speech().onTranscriptAction?.('do not search', false));
        if (cancel === 'close') act(() => session.closeVoiceOverlay());
        else render({ suspendWhen: true });
        expect(controls.stopListening).toHaveBeenCalledOnce();
        expect(session.voiceOverlayOpen).toBe(false);
        expect(session.overlayTranscript).toBe('');
        act(() => speech().onListeningEndAction?.('late browser result'));
        expect(search).not.toHaveBeenCalled();
        expect(toast).not.toHaveBeenCalled();

        render();
        act(() => session.startVoiceSession());
        act(() => speech().onListeningEndAction?.('  new query  '));
        expect(search).toHaveBeenCalledExactlyOnceWith('new query karaoke', null);
        act(() => root.render(null));
        expect(controls.stopListening).toHaveBeenCalledTimes(2);
    },
);

it('shows a repeat prompt when Web Speech falls back to server STT', () => {
    render();
    act(() => speech().onServerFallbackAction?.());
    expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'voice-search-fallback', title: 'voiceServerFallback' }),
    );
});

it('does not search after dismiss when server STT defers finishWithSearch', () => {
    vi.useFakeTimers();
    controls.useServerEngine = true;
    render();
    act(() => session.startVoiceSession());
    act(() => speech().onTranscriptAction?.('  blue moon  ', true));
    act(() => session.closeVoiceOverlay());
    act(() => vi.advanceTimersByTime(500));
    expect(search).not.toHaveBeenCalled();
    vi.useRealTimers();
});

it('keeps server STT busy until a transcript has been visible for 450 ms', () => {
    vi.useFakeTimers();
    controls.useServerEngine = true;
    controls.isProcessing = true;
    render();
    act(() => session.startVoiceSession());
    act(() => session.handleVoiceMicPress());
    expect(controls.toggleListening).not.toHaveBeenCalled();
    expect(controls.stopListening).not.toHaveBeenCalled();

    controls.isProcessing = false;
    render();
    act(() => session.handleVoiceMicPress());
    expect(controls.toggleListening).toHaveBeenCalledOnce();
    act(() => {
        speech().onListeningEndAction?.('not the server transcript');
        speech().onTranscriptAction?.('   ', true);
        vi.advanceTimersByTime(450);
    });
    expect(search).not.toHaveBeenCalled();
    act(() => speech().onTranscriptAction?.('  blue moon  ', true));
    expect(session.overlayTranscript).toBe('  blue moon  ');
    act(() => vi.advanceTimersByTime(449));
    expect(search).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(search).toHaveBeenCalledExactlyOnceWith('blue moon karaoke', null);
    expect(session.voiceOverlayOpen).toBe(false);
    expect(toast).not.toHaveBeenCalled();
});
