'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

import { createRecordingVad } from '@/lib/recording-vad';
import { STT_MAX_PROMPT_BYTES, STT_MAX_PROMPT_PHRASES } from '@/lib/stt-config';
import { collectVoiceContextPhrases } from '@/lib/voice-search-candidates';
import { localeToSpeechLanguage } from '@/lib/speech-recognition';

const MAX_RECORDING_MS = 15_000;

type UseSttRecordingOptions = {
    locale: string;
    onTranscript: (transcript: string) => void;
    onError?: (message: string) => void;
    enabled?: boolean;
    cancelledRef?: RefObject<boolean>;
};

function pickMimeType(): string | undefined {
    if (typeof MediaRecorder === 'undefined') {
        return undefined;
    }

    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
    return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

function buildPromptField(): string {
    const phrases = collectVoiceContextPhrases(STT_MAX_PROMPT_PHRASES);
  const joined = phrases.join('\n');
    if (joined.length <= STT_MAX_PROMPT_BYTES) {
        return joined;
    }
    let size = 0;
    const limited: string[] = [];
    for (const phrase of phrases) {
        const next = size === 0 ? phrase.length : size + 1 + phrase.length;
        if (next > STT_MAX_PROMPT_BYTES) {
            break;
        }
        limited.push(phrase);
        size = next;
    }
    return limited.join('\n');
}

export function useSttRecording({
    locale,
    onTranscript,
    onError,
    enabled = true,
    cancelledRef,
}: UseSttRecordingOptions) {
    const [isListening, setIsListening] = useState(false);
    const [isProcessing, setIsProcessing] = useState(false);
    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const mediaStreamRef = useRef<MediaStream | null>(null);
    const chunksRef = useRef<Blob[]>([]);
    const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const vadRef = useRef<ReturnType<typeof createRecordingVad> | null>(null);
    const discardRecordingRef = useRef(false);
    const onTranscriptRef = useRef(onTranscript);
    const onErrorRef = useRef(onError);

    useEffect(() => {
        onTranscriptRef.current = onTranscript;
    }, [onTranscript]);

    useEffect(() => {
        onErrorRef.current = onError;
    }, [onError]);

    const releaseStream = useCallback(() => {
        vadRef.current?.dispose();
        vadRef.current = null;
        mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
    }, []);

    const clearStopTimer = useCallback(() => {
        if (stopTimerRef.current) {
            clearTimeout(stopTimerRef.current);
            stopTimerRef.current = null;
        }
    }, []);

    const transcribeBlob = useCallback(
        async (blob: Blob) => {
            setIsProcessing(true);
            try {
                const formData = new FormData();
                const extension = blob.type.includes('mp4') ? 'm4a' : 'webm';
                formData.append('file', blob, `recording.${extension}`);
                formData.append('language', localeToSpeechLanguage(locale));
                const prompt = buildPromptField();
                if (prompt) {
                    formData.append('prompt', prompt);
                }

                const response = await fetch('/api/speech/transcribe', {
                    method: 'POST',
                    body: formData,
                });

                const payload = (await response.json()) as { text?: string; error?: string };
                if (!response.ok) {
                    onErrorRef.current?.(payload.error ?? 'Transcription failed');
                    return;
                }

                const text = payload.text?.trim();
                if (text) {
                    onTranscriptRef.current(text);
                } else {
                    onErrorRef.current?.('no-speech');
                }
            } catch {
                onErrorRef.current?.('network');
            } finally {
                setIsProcessing(false);
            }
        },
        [locale],
    );

    const stopListening = useCallback(() => {
        clearStopTimer();
        const recorder = mediaRecorderRef.current;
        if (!recorder || recorder.state === 'inactive') {
            setIsListening(false);
            releaseStream();
            return;
        }
        recorder.stop();
    }, [clearStopTimer, releaseStream]);

    const startListening = useCallback(async () => {
        if (!enabled || isListening || isProcessing) {
            return;
        }

        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
            onErrorRef.current?.('not-allowed');
            return;
        }

        discardRecordingRef.current = false;
        chunksRef.current = [];

        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            mediaStreamRef.current = stream;

            const vad = createRecordingVad();
            vadRef.current = vad;
            if (vad) {
                vad.attach(stream);
                vad.onSilenceAfterSpeech(() => {
                    if (!discardRecordingRef.current) {
                        stopListening();
                    }
                });
                vad.onNoSpeechTimeout(() => {
                    discardRecordingRef.current = true;
                    stopListening();
                });
            }

            const mimeType = pickMimeType();
            const recorder = mimeType
                ? new MediaRecorder(stream, { mimeType })
                : new MediaRecorder(stream);

            recorder.ondataavailable = (event) => {
                if (event.data.size > 0) {
                    chunksRef.current.push(event.data);
                }
            };

            recorder.onerror = () => {
                setIsListening(false);
                releaseStream();
                onErrorRef.current?.('audio-capture');
            };

            recorder.onstop = () => {
                setIsListening(false);
                releaseStream();
                mediaRecorderRef.current = null;

                if (cancelledRef?.current || discardRecordingRef.current) {
                    chunksRef.current = [];
                    return;
                }

                const blob = new Blob(chunksRef.current, {
                    type: recorder.mimeType || mimeType || 'audio/webm',
                });
                chunksRef.current = [];

                if (blob.size === 0) {
                    onErrorRef.current?.('no-speech');
                    return;
                }

                void transcribeBlob(blob);
            };

            mediaRecorderRef.current = recorder;
            recorder.start();
            setIsListening(true);

            stopTimerRef.current = setTimeout(() => {
                stopListening();
            }, MAX_RECORDING_MS);
        } catch {
            releaseStream();
            onErrorRef.current?.('not-allowed');
        }
    }, [cancelledRef, enabled, isListening, isProcessing, releaseStream, stopListening, transcribeBlob]);

    const toggleListening = useCallback(() => {
        if (isListening) {
            stopListening();
            return;
        }
        void startListening();
    }, [isListening, startListening, stopListening]);

    useEffect(() => {
        return () => {
            clearStopTimer();
            if (mediaRecorderRef.current?.state === 'recording') {
                mediaRecorderRef.current.stop();
            }
            releaseStream();
        };
    }, [clearStopTimer, releaseStream]);

    return {
        isRecording: isListening,
        isProcessing,
        toggleListening,
        stopListening,
    };
}