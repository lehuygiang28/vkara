// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useSttRecording } from '@/hooks/use-stt-recording';

vi.mock('@/lib/voice-search-candidates', () => ({
    collectVoiceContextPhrases: () =>
        Array.from({ length: 40 }, (_, index) => `phrase number ${index} `.repeat(8)),
}));

class Recorder {
    static instance: Recorder;
    static isTypeSupported = vi.fn<(type: string) => boolean>();

    state = 'inactive';
    mimeType: string;
    onstop?: () => void;
    onerror?: () => void;
    ondataavailable?: (event: { data: Blob }) => void;

    constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
        this.mimeType = options?.mimeType ?? '';
        Recorder.instance = this;
    }

    start() {
        this.state = 'recording';
    }
    stop() {
        this.state = 'inactive';
        this.onstop?.();
    }
    emitAudio() {
        this.ondataavailable?.({ data: new Blob(['audio']) });
    }
}

const stopTrack = vi.fn();
const getUserMedia = vi.fn();
const fetchAudio = vi.fn<typeof fetch>();
const onTranscript = vi.fn();
const onError = vi.fn();
let root: Root;
let recording: ReturnType<typeof useSttRecording>;

function Probe({ enabled = true, locale = 'vi' }: { enabled?: boolean; locale?: 'vi' | 'en' }) {
    recording = useSttRecording({ locale, enabled, onTranscript, onError });
    return null;
}

async function toggle() {
    await act(async () => recording.toggleListening());
}

beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('MediaRecorder', Recorder);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    vi.stubGlobal('fetch', fetchAudio);
    getUserMedia.mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
    root = createRoot(document.createElement('div'));
});

afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it('sends the English UI locale hint when locale is en', async () => {
    Recorder.isTypeSupported.mockImplementation((type) => type === 'audio/webm');
    const response = Promise.withResolvers<Response>();
    fetchAudio.mockReturnValue(response.promise);
    act(() => root.render(createElement(Probe, { locale: 'en' })));
    await toggle();
    Recorder.instance.emitAudio();
    await act(async () => Recorder.instance.stop());
    const [, request] = fetchAudio.mock.calls[0] ?? [];
    if (!(request?.body instanceof FormData)) throw new Error('Expected multipart upload');
    expect(request.body.get('language')).toBe('en');
    await act(async () => response.resolve(Response.json({ text: 'hello', language: 'en' })));
});

it('auto-stops at 15 seconds, uploads the MP4, and does not restart while transcribing', async () => {
    Recorder.isTypeSupported.mockImplementation((type) => type === 'audio/mp4');
    const response = Promise.withResolvers<Response>();
    fetchAudio.mockReturnValue(response.promise);
    act(() => root.render(createElement(Probe, {})));
    await toggle();
    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({ audio: true });
    expect(recording.isRecording).toBe(true);
    Recorder.instance.emitAudio();
    act(() => vi.advanceTimersByTime(14_999));
    expect(fetchAudio).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(1));
    expect(recording.isRecording).toBe(false);
    expect(recording.isProcessing).toBe(true);
    expect(stopTrack).toHaveBeenCalledOnce();
    await toggle();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    const [url, request] = fetchAudio.mock.calls[0] ?? [];
    expect(url).toBe('/api/speech/transcribe');
    expect(request?.method).toBe('POST');
    if (!(request?.body instanceof FormData)) throw new Error('Expected a multipart audio upload');
    expect(request.body.get('language')).toBe('vi');
    expect(String(request.body.get('prompt') ?? '').length).toBeLessThanOrEqual(4 * 1024);
    const file = request.body.get('file');
    if (!(file instanceof Blob)) throw new Error('Expected an audio file');
    expect(file.type).toBe('audio/mp4');
    await expect(file.text()).resolves.toBe('audio');
    await act(async () => response.resolve(Response.json({ text: '  Hello  ' })));
    expect(onTranscript).toHaveBeenCalledExactlyOnceWith('Hello');
    expect(onError).not.toHaveBeenCalled();
    expect(recording.isProcessing).toBe(false);
});

it.each([
    { name: 'blank transcript', result: () => Response.json({ text: ' ' }), error: 'no-speech' },
    {
        name: 'explicit server error',
        result: () => Response.json({ error: 'quota' }, { status: 429 }),
        error: 'quota',
    },
    {
        name: 'generic server error',
        result: () => Response.json({}, { status: 500 }),
        error: 'Transcription failed',
    },
    {
        name: 'request failure',
        result: () => {
            throw new TypeError('Offline');
        },
        error: 'network',
    },
])('ends processing and reports $name after manual stop', async ({ result, error }) => {
    fetchAudio.mockImplementation(async () => result());
    act(() => root.render(createElement(Probe, {})));
    await toggle();
    Recorder.instance.emitAudio();
    await toggle();
    expect(fetchAudio).toHaveBeenCalledTimes(1);
    expect(onTranscript).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledExactlyOnceWith(error);
    expect(recording).toMatchObject({ isRecording: false, isProcessing: false });
});

it('does not upload an empty recording and releases the microphone on recorder error', async () => {
    act(() => root.render(createElement(Probe, {})));
    act(() => recording.stopListening());
    await toggle();
    Recorder.instance.ondataavailable?.({ data: new Blob([]) });
    await toggle();
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledExactlyOnceWith('no-speech');

    await toggle();
    Recorder.instance.state = 'inactive';
    act(() => Recorder.instance.onerror?.());
    expect(stopTrack).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenLastCalledWith('audio-capture');
    expect(recording.isRecording).toBe(false);
    expect(fetchAudio).not.toHaveBeenCalled();
});

it('does not request audio while disabled and handles missing microphone APIs and rejected permission', async () => {
    act(() => root.render(createElement(Probe, { enabled: false })));
    await toggle();
    expect(getUserMedia).not.toHaveBeenCalled();

    vi.stubGlobal('navigator', undefined);
    act(() => root.render(createElement(Probe, {})));
    await toggle();
    expect(onError).toHaveBeenCalledExactlyOnceWith('not-allowed');

    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    getUserMedia.mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
    await toggle();
    expect(onError).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenLastCalledWith('not-allowed');
    expect(recording.isRecording).toBe(false);
    expect(fetchAudio).not.toHaveBeenCalled();
});

it('releases an active microphone on unmount even when no audio was captured', async () => {
    act(() => root.render(createElement(Probe, {})));
    await toggle();
    expect(recording.isRecording).toBe(true);
    act(() => root.render(null));
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(fetchAudio).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
});

it('releases the microphone if the browser has no recorder', async () => {
    vi.stubGlobal('MediaRecorder', undefined);
    act(() => root.render(createElement(Probe, {})));
    await toggle();
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledExactlyOnceWith('not-allowed');
    expect(recording.isRecording).toBe(false);
});