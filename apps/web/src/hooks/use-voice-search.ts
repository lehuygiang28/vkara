'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';

import {
    isWebSpeechRecognitionSupported,
    localeToSpeechRecognitionLang,
} from '@/lib/speech-recognition';
import { useAppSettingsStore } from '@/store/appSettingsStore';
import {
    useSpeechRecognition,
    type SpeechRecognitionErrorCode,
} from '@/hooks/use-speech-recognition';
import { useSttAvailable } from '@/hooks/use-stt-available';
import { useSttRecording } from '@/hooks/use-stt-recording';

const SERVER_FALLBACK_ERRORS: ReadonlySet<SpeechRecognitionErrorCode | string> = new Set([
    'network',
    'service-not-allowed',
    'audio-capture',
]);

type UseVoiceSearchOptions = {
    locale: string;
    onTranscriptAction: (transcript: string, isFinal: boolean) => void;
    onListeningEndAction?: (transcript: string) => void;
    onErrorAction?: (error: SpeechRecognitionErrorCode | string) => void;
    onServerFallbackAction?: () => void;
    cancelRecordingRef?: RefObject<boolean>;
};

export function useVoiceSearch({
    locale,
    onTranscriptAction: onTranscript,
    onListeningEndAction: onListeningEnd,
    onErrorAction: onError,
    onServerFallbackAction,
    cancelRecordingRef,
}: UseVoiceSearchOptions) {
    const useServerSttVoiceSearch = useAppSettingsStore((state) => state.useServerSttVoiceSearch);
    const { sttAvailable } = useSttAvailable();

    const [serverFallbackActive, setServerFallbackActive] = useState(false);
    const suppressWebSpeechEndRef = useRef(false);
    const pendingFallbackStartRef = useRef(false);

    const webSpeechSupported = isWebSpeechRecognitionSupported();
    const useServerEngine =
        sttAvailable && (useServerSttVoiceSearch || !webSpeechSupported || serverFallbackActive);

    const speechLang = localeToSpeechRecognitionLang(locale);

    const handleWebSpeechError = useCallback(
        (error: SpeechRecognitionErrorCode) => {
            if (
                sttAvailable &&
                SERVER_FALLBACK_ERRORS.has(error) &&
                !serverFallbackActive &&
                !useServerSttVoiceSearch
            ) {
                suppressWebSpeechEndRef.current = true;
                setServerFallbackActive(true);
                onServerFallbackAction?.();
                pendingFallbackStartRef.current = true;
                return;
            }
            onError?.(error);
        },
        [
            onError,
            onServerFallbackAction,
            serverFallbackActive,
            sttAvailable,
            useServerSttVoiceSearch,
        ],
    );

    const webSpeech = useSpeechRecognition({
        lang: speechLang,
        onTranscriptAction: onTranscript,
        onListeningEndAction: onListeningEnd,
        onErrorAction: handleWebSpeechError,
        enabled: !useServerEngine,
        suppressOnEndRef: suppressWebSpeechEndRef,
    });

    const serverStt = useSttRecording({
        locale,
        onTranscript: (text) => onTranscript(text, true),
        onError,
        enabled: useServerEngine,
        cancelledRef: cancelRecordingRef,
    });

    useEffect(() => {
        if (!useServerEngine || !pendingFallbackStartRef.current) {
            return;
        }
        pendingFallbackStartRef.current = false;
        void serverStt.toggleListening();
    }, [serverStt, useServerEngine]);

    const active = useServerEngine ? serverStt : webSpeech;

    const voiceEngine = useMemo<'server-stt' | 'webspeech' | 'none'>(() => {
        if (useServerEngine) {
            return 'server-stt';
        }
        if (webSpeechSupported) {
            return 'webspeech';
        }
        return 'none';
    }, [useServerEngine, webSpeechSupported]);

    const isRecording = useServerEngine ? serverStt.isRecording : webSpeech.isListening;
    const isProcessing = useServerEngine ? serverStt.isProcessing : false;

    return {
        isVoiceSupported: webSpeechSupported || sttAvailable,
        isRecording,
        isProcessing,
        isListening: isRecording || isProcessing,
        toggleListening: active.toggleListening,
        stopListening: active.stopListening,
        startListening: useServerEngine ? serverStt.toggleListening : webSpeech.startListening,
        voiceEngine,
        sttAvailable,
        webSpeechSupported,
        useServerEngine,
        serverFallbackActive,
    };
}