// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useVoiceSearch } from '@/hooks/use-voice-search';
import { useAppSettingsStore } from '@/store/appSettingsStore';

class BrowserRecognition {
    static instance: BrowserRecognition;

    lang = '';
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onresult:
        | ((event: { results: Array<{ 0: { transcript: string }; isFinal: boolean }> }) => void)
        | null = null;
    onerror: ((event: Pick<SpeechRecognitionErrorEvent, 'error'>) => void) | null = null;
    abort = vi.fn();

    constructor() {
        BrowserRecognition.instance = this;
    }

    start() {
        this.onstart?.();
    }
    stop() {
        this.onend?.();
    }

    emitResult(transcript: string, isFinal: boolean) {
        this.onresult?.({ results: [{ 0: { transcript }, isFinal }] });
    }
}

class BrowserRecorder {
    static instance: BrowserRecorder;

    static isTypeSupported(type: string) {
        return type === 'audio/mp4';
    }

    mimeType: string;
    state: RecordingState = 'inactive';
    ondataavailable: ((event: Pick<BlobEvent, 'data'>) => void) | null = null;
    onstop: (() => void) | null = null;

    constructor(_stream: MediaStream, options: MediaRecorderOptions) {
        this.mimeType = options.mimeType ?? '';
        BrowserRecorder.instance = this;
    }

    start() {
        this.state = 'recording';
    }
    stop() {
        this.state = 'inactive';
        this.onstop?.();
    }
}

let root: Root;
let voice: ReturnType<typeof useVoiceSearch>;
const transcript = vi.fn();
const listeningEnd = vi.fn();
const error = vi.fn();
const stopTrack = vi.fn();
const getUserMedia = vi.fn();
const fetchSpeech = vi.fn<typeof fetch>();

function Probe() {
    voice = useVoiceSearch({
        locale: 'vi',
        onTranscriptAction: transcript,
        onListeningEndAction: listeningEnd,
        onErrorAction: error,
    });
    return null;
}

beforeEach(() => {
    vi.clearAllMocks();
    fetchSpeech.mockReset().mockResolvedValue(Response.json({ whisperAvailable: true }));
    getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('SpeechRecognition', BrowserRecognition);
    vi.stubGlobal('MediaRecorder', BrowserRecorder);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    vi.stubGlobal('fetch', fetchSpeech);
    root = createRoot(document.createElement('div'));
});

afterEach(() => {
    act(() => root.unmount());
    useAppSettingsStore.setState(useAppSettingsStore.getInitialState());
    localStorage.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it('uses browser speech by default, reports interim and final text, and aborts on unmount', async () => {
    await act(() => root.render(createElement(Probe)));
    expect(voice.voiceEngine).toBe('webspeech');
    expect(voice.whisperAvailable).toBe(true);
    expect(BrowserRecognition.instance.lang).toBe('vi-VN');

    act(() => voice.toggleListening());
    expect(voice.isRecording).toBe(true);
    act(() => {
        BrowserRecognition.instance.emitResult('  tinh ', false);
        BrowserRecognition.instance.emitResult('  tinh ca ', true);
    });
    expect(transcript.mock.calls).toEqual([
        ['tinh', false],
        ['tinh ca', true],
    ]);
    act(() => voice.toggleListening());
    expect(listeningEnd).toHaveBeenCalledExactlyOnceWith('tinh ca');
    expect(voice.isListening).toBe(false);

    act(() => voice.toggleListening());
    act(() => BrowserRecognition.instance.onerror?.({ error: 'not-allowed' }));
    expect(error).toHaveBeenCalledExactlyOnceWith('not-allowed');
    expect(voice.isListening).toBe(false);
    expect(getUserMedia).not.toHaveBeenCalled();

    act(() => root.render(null));
    expect(BrowserRecognition.instance.abort).toHaveBeenCalledTimes(1);
});

it('uploads recorded audio at the time limit and keeps voice search busy until transcription returns', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pending = Promise.withResolvers<Response>();
    fetchSpeech
        .mockResolvedValueOnce(Response.json({ whisperAvailable: true }))
        .mockReturnValueOnce(pending.promise);
    useAppSettingsStore.getState().setUseWhisperVoiceSearch(true);

    await act(() => root.render(createElement(Probe)));
    expect(voice.voiceEngine).toBe('whisper');
    await act(async () => voice.toggleListening());
    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({ audio: true });
    expect(voice.isRecording).toBe(true);

    const chunk = new Blob(['recorded audio'], { type: 'audio/mp4' });
    act(() => {
        BrowserRecorder.instance.ondataavailable?.({ data: chunk });
        vi.advanceTimersByTime(14_999);
    });
    expect(voice.isRecording).toBe(true);
    expect(fetchSpeech).toHaveBeenCalledTimes(1);

    act(() => vi.advanceTimersByTime(1));
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(voice).toMatchObject({ isRecording: false, isProcessing: true, isListening: true });
    expect(fetchSpeech).toHaveBeenLastCalledWith('/api/speech/transcribe', {
        method: 'POST',
        body: expect.any(FormData),
    });
    const body = fetchSpeech.mock.lastCall?.[1]?.body;
    if (!(body instanceof FormData)) throw new Error('Expected a multipart audio upload');
    expect(body.get('language')).toBe('vi');
    const file = body.get('file');
    if (!(file instanceof File)) throw new Error('Expected an audio file');
    expect(file.type).toBe('audio/mp4');
    expect(await file.text()).toBe('recorded audio');

    act(() => voice.toggleListening());
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve(Response.json({ text: '  tinh ca  ' })));
    expect(transcript).toHaveBeenCalledExactlyOnceWith('tinh ca', true);
    expect(voice).toMatchObject({ isRecording: false, isProcessing: false, isListening: false });
    expect(error).not.toHaveBeenCalled();
});

it('falls back to Whisper without browser speech and does not upload an empty recording', async () => {
    vi.stubGlobal('SpeechRecognition', undefined);
    await act(() => root.render(createElement(Probe)));
    expect(voice.voiceEngine).toBe('whisper');

    await act(async () => voice.toggleListening());
    expect(voice.isRecording).toBe(true);
    act(() => voice.stopListening());
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledExactlyOnceWith('no-speech');
    expect(fetchSpeech.mock.calls).toEqual([['/api/speech/status']]);
    expect(transcript).not.toHaveBeenCalled();
    expect(voice.isListening).toBe(false);
});
