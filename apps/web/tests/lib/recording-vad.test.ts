// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRecordingVad } from '@/lib/recording-vad';

class FakeAnalyser {
    fftSize = 512;
    disconnect = vi.fn();
    private samples: Uint8Array = new Uint8Array(512).fill(128);

    setRms(rms: number) {
        const amplitude = Math.min(127, Math.max(0, Math.round(rms * 128)));
        this.samples.fill(128 + amplitude);
    }

    getByteTimeDomainData(target: Uint8Array) {
        target.set(this.samples.subarray(0, target.length));
    }
}

let analyser: FakeAnalyser;
let now = 0;
let pendingFrame: FrameRequestCallback | null = null;
let cancelAnimationFrameMock: ReturnType<typeof vi.fn>;

function runFrames(timeMs: number, count: number) {
    now = timeMs;
    for (let i = 0; i < count; i += 1) {
        if (!pendingFrame) {
            break;
        }
        const frame = pendingFrame;
        pendingFrame = null;
        frame(now);
    }
}

beforeEach(() => {
    now = 0;
    pendingFrame = null;
    vi.stubGlobal('performance', { now: () => now });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        pendingFrame = callback;
        return 1;
    });
    cancelAnimationFrameMock = vi.fn();
    vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrameMock);
    vi.stubGlobal(
        'AudioContext',
        class {
            createAnalyser() {
                analyser = new FakeAnalyser();
                return analyser;
            }
            createMediaStreamSource() {
                return { connect: vi.fn(), disconnect: vi.fn() };
            }
            close = vi.fn();
        },
    );
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('createRecordingVad', () => {
    it('returns null when Web Audio is unavailable', () => {
        vi.stubGlobal('AudioContext', undefined);
        vi.stubGlobal('webkitAudioContext', undefined);
        expect(createRecordingVad()).toBeNull();
    });

    it('uses webkitAudioContext when AudioContext is missing', () => {
        vi.stubGlobal('AudioContext', undefined);
        vi.stubGlobal(
            'webkitAudioContext',
            class {
                createAnalyser() {
                    analyser = new FakeAnalyser();
                    return analyser;
                }
                createMediaStreamSource() {
                    return { connect: vi.fn(), disconnect: vi.fn() };
                }
                close = vi.fn();
            },
        );
        expect(createRecordingVad()).not.toBeNull();
    });

    it('fires onNoSpeechTimeout when nothing is heard', () => {
        const vad = createRecordingVad({
            noSpeechTimeoutMs: 100,
            silenceMs: 50,
            analyserFftSize: 512,
            speechThreshold: 0.05,
        });
        if (!vad) throw new Error('Expected VAD');
        const onNoSpeech = vi.fn();
        vad.onNoSpeechTimeout(onNoSpeech);
        vad.attach({} as MediaStream);
        analyser.setRms(0);
        runFrames(0, 1);
        runFrames(150, 5);
        expect(onNoSpeech).toHaveBeenCalledOnce();
        vad.dispose();
    });

    it('notifies when speech starts', () => {
        const vad = createRecordingVad({ speechThreshold: 0.02 });
        if (!vad) throw new Error('Expected VAD');
        const onSpeech = vi.fn();
        vad.onSpeechStart(onSpeech);
        vad.attach({} as MediaStream);
        analyser.setRms(0.2);
        runFrames(10, 1);
        expect(onSpeech).toHaveBeenCalledOnce();
        vad.dispose();
    });

    it('ignores a second attach on the same controller', () => {
        const vad = createRecordingVad();
        if (!vad) throw new Error('Expected VAD');
        const stream = {} as MediaStream;
        vad.attach(stream);
        const firstAnalyser = analyser;
        vad.attach(stream);
        expect(analyser).toBe(firstAnalyser);
        vad.dispose();
    });

    it('cancels the animation frame loop on dispose', () => {
        const vad = createRecordingVad();
        if (!vad) throw new Error('Expected VAD');
        vad.attach({} as MediaStream);
        expect(cancelAnimationFrameMock).not.toHaveBeenCalled();
        vad.dispose();
        expect(cancelAnimationFrameMock).toHaveBeenCalledWith(1);
    });

    it('fires onSilenceAfterSpeech once speech stops', () => {
        const vad = createRecordingVad({
            silenceMs: 100,
            noSpeechTimeoutMs: 5_000,
            analyserFftSize: 512,
            speechThreshold: 0.02,
        });
        if (!vad) throw new Error('Expected VAD');
        const onSilence = vi.fn();
        vad.onSilenceAfterSpeech(onSilence);
        vad.attach({} as MediaStream);

        analyser.setRms(0.2);
        runFrames(10, 2);
        analyser.setRms(0);
        runFrames(50, 2);
        runFrames(200, 8);
        expect(onSilence).toHaveBeenCalledOnce();
        vad.dispose();
    });
});