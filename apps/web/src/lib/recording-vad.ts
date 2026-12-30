export type RecordingVadOptions = {
    silenceMs?: number;
    noSpeechTimeoutMs?: number;
    analyserFftSize?: number;
    speechThreshold?: number;
};

export type RecordingVadController = {
    attach: (stream: MediaStream) => void;
    onSpeechStart: (listener: () => void) => void;
    onSilenceAfterSpeech: (listener: () => void) => void;
    onNoSpeechTimeout: (listener: () => void) => void;
    dispose: () => void;
};

const DEFAULT_SILENCE_MS = 1_200;
const DEFAULT_NO_SPEECH_MS = 5_000;
const DEFAULT_FFT = 512;
const DEFAULT_THRESHOLD = 0.02;

type AudioContextConstructor = typeof AudioContext;

function getAudioContextConstructor(): AudioContextConstructor | undefined {
    if (typeof window === 'undefined') {
        return undefined;
    }
    const w = window as typeof window & {
        webkitAudioContext?: AudioContextConstructor;
    };
    return window.AudioContext ?? w.webkitAudioContext;
}

export function createRecordingVad(options: RecordingVadOptions = {}): RecordingVadController | null {
    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) {
        return null;
    }

    const silenceMs = options.silenceMs ?? DEFAULT_SILENCE_MS;
    const noSpeechTimeoutMs = options.noSpeechTimeoutMs ?? DEFAULT_NO_SPEECH_MS;
    const fftSize = options.analyserFftSize ?? DEFAULT_FFT;
    const speechThreshold = options.speechThreshold ?? DEFAULT_THRESHOLD;

    let audioContext: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let rafId = 0;
    let sawSpeech = false;
    let silenceSince: number | null = null;
    let speechStartAt: number | null = null;

    let speechStartListener: (() => void) | undefined;
    let silenceListener: (() => void) | undefined;
    let noSpeechListener: (() => void) | undefined;

    const buffer = new Uint8Array(fftSize);

    const tick = (now: number) => {
        if (!analyser) {
            return;
        }
        analyser.getByteTimeDomainData(buffer);
        let sum = 0;
        for (let i = 0; i < buffer.length; i += 1) {
            const centered = (buffer[i]! - 128) / 128;
            sum += centered * centered;
        }
        const rms = Math.sqrt(sum / buffer.length);
        const speaking = rms > speechThreshold;

        if (speaking) {
            if (!sawSpeech) {
                sawSpeech = true;
                speechStartAt = now;
                speechStartListener?.();
            }
            silenceSince = null;
        } else if (sawSpeech) {
            if (silenceSince === null) {
                silenceSince = now;
            } else if (now - silenceSince >= silenceMs) {
                silenceListener?.();
                return;
            }
        } else if (speechStartAt !== null && now - speechStartAt >= noSpeechTimeoutMs) {
            noSpeechListener?.();
            return;
        }

        rafId = window.requestAnimationFrame(tick);
    };

    return {
        attach(stream: MediaStream) {
            if (audioContext) {
                return;
            }
            const context = new AudioCtx();
            audioContext = context;
            analyser = context.createAnalyser();
            analyser.fftSize = fftSize;
            source = context.createMediaStreamSource(stream);
            source.connect(analyser);
            speechStartAt = performance.now();
            rafId = window.requestAnimationFrame(tick);
        },
        onSpeechStart(listener) {
            speechStartListener = listener;
        },
        onSilenceAfterSpeech(listener) {
            silenceListener = listener;
        },
        onNoSpeechTimeout(listener) {
            noSpeechListener = listener;
        },
        dispose() {
            if (rafId) {
                window.cancelAnimationFrame(rafId);
                rafId = 0;
            }
            source?.disconnect();
            analyser?.disconnect();
            void audioContext?.close();
            audioContext = null;
            analyser = null;
            source = null;
            sawSpeech = false;
            silenceSince = null;
            speechStartAt = null;
        },
    };
}