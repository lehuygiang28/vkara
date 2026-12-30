'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { UiLocale } from '@vkara/curated-playlists';

import { toast } from '@/hooks/use-toast';
import type { SpeechRecognitionErrorCode } from '@/hooks/use-speech-recognition';
import { useVoiceSearch } from '@/hooks/use-voice-search';
import { useScopedI18n } from '@/locales/client';
import {
    collectVoiceSearchCandidates,
    prefetchCuratedVoiceCandidates,
} from '@/lib/voice-search-candidates';
import { resolveVoiceSearchQuery } from '@/lib/voice-query-match';

type UseVoiceSearchSessionOptions = {
    locale: string;
    isKaraoke?: boolean;
    onSearchAction: (query: string, voiceMatchVideoId?: string | null) => void;
    onClearSuggestionsAction?: () => void;
    /** Stop capture when parent UI is busy (e.g. search in flight). */
    suspendWhen?: boolean;
};

export function useVoiceSearchSession({
    locale,
    isKaraoke = true,
    onSearchAction,
    onClearSuggestionsAction,
    suspendWhen = false,
}: UseVoiceSearchSessionOptions) {
    const t = useScopedI18n('videoSearch');
    const [voiceOverlayOpen, setVoiceOverlayOpen] = useState(false);
    const [overlayTranscript, setOverlayTranscript] = useState('');

    const overlayTranscriptRef = useRef('');
    const useServerEngineRef = useRef(false);
    const searchCommittedRef = useRef(false);
    const manualStopPendingRef = useRef(false);
    const cancelPendingRef = useRef(false);
    const cancelRecordingRef = useRef(false);
    const serverFinishTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const isKaraokeRef = useRef(isKaraoke);

    const clearDeferredServerSearch = useCallback(() => {
        if (serverFinishTimerRef.current !== null) {
            clearTimeout(serverFinishTimerRef.current);
            serverFinishTimerRef.current = null;
        }
    }, []);

    const resetSessionFlags = useCallback(() => {
        clearDeferredServerSearch();
        searchCommittedRef.current = false;
        manualStopPendingRef.current = false;
        cancelPendingRef.current = false;
        cancelRecordingRef.current = false;
    }, [clearDeferredServerSearch]);

    const handleSpeechError = useCallback(
        (error: SpeechRecognitionErrorCode | string) => {
            resetSessionFlags();
            setVoiceOverlayOpen(false);
            setOverlayTranscript('');
            overlayTranscriptRef.current = '';

            let description = t('voiceError');
            if (error === 'not-allowed' || error === 'service-not-allowed') {
                description = t('voicePermissionDenied');
            } else if (error === 'no-speech') {
                description = t('voiceNoSpeech');
            } else if (error === 'network') {
                description = t('voiceNetworkError');
            }

            toast({ id: 'voice-search-error', title: description, variant: 'error' });
        },
        [resetSessionFlags, t],
    );

    const finishWithSearch = useCallback(
        (trimmed: string) => {
            if (cancelPendingRef.current || searchCommittedRef.current || !trimmed) {
                return;
            }

            const resolution = resolveVoiceSearchQuery(trimmed, collectVoiceSearchCandidates(), {
                isKaraoke: isKaraokeRef.current,
            });
            if (!resolution.searchQuery) {
                handleSpeechError('no-speech');
                return;
            }

            searchCommittedRef.current = true;
            manualStopPendingRef.current = false;
            onClearSuggestionsAction?.();
            setVoiceOverlayOpen(false);
            setOverlayTranscript('');
            overlayTranscriptRef.current = '';

            onSearchAction(resolution.searchQuery, resolution.matchedVideoId);
        },
        [handleSpeechError, onClearSuggestionsAction, onSearchAction],
    );

    const handleSpeechTranscript = useCallback(
        (transcript: string, isFinal: boolean) => {
            const trimmed = transcript.trim();
            setOverlayTranscript(transcript);
            overlayTranscriptRef.current = transcript;

            if (useServerEngineRef.current) {
                if (!trimmed) {
                    return;
                }
                clearDeferredServerSearch();
                serverFinishTimerRef.current = setTimeout(() => {
                    serverFinishTimerRef.current = null;
                    finishWithSearch(trimmed);
                }, 450);
                return;
            }

            if (isFinal && trimmed) {
                finishWithSearch(trimmed);
            }
        },
        [clearDeferredServerSearch, finishWithSearch],
    );

    const handleListeningEnd = useCallback(
        (transcript: string) => {
            if (useServerEngineRef.current) {
                return;
            }

            if (cancelPendingRef.current) {
                cancelPendingRef.current = false;
                resetSessionFlags();
                return;
            }

            if (searchCommittedRef.current) {
                resetSessionFlags();
                return;
            }

            const trimmed = transcript.trim() || overlayTranscriptRef.current.trim();
            if (manualStopPendingRef.current) {
                manualStopPendingRef.current = false;
                if (trimmed) {
                    finishWithSearch(trimmed);
                } else {
                    handleSpeechError('no-speech');
                }
                return;
            }

            if (trimmed) {
                finishWithSearch(trimmed);
                return;
            }

            handleSpeechError('no-speech');
        },
        [finishWithSearch, handleSpeechError, resetSessionFlags],
    );

    const handleServerFallback = useCallback(() => {
        toast({
            id: 'voice-search-fallback',
            title: t('voiceServerFallback'),
            variant: 'default',
        });
    }, [t]);

    const {
        isVoiceSupported,
        isRecording,
        isProcessing,
        toggleListening,
        stopListening,
        useServerEngine,
    } = useVoiceSearch({
        locale,
        onTranscriptAction: handleSpeechTranscript,
        onListeningEndAction: handleListeningEnd,
        onErrorAction: handleSpeechError,
        onServerFallbackAction: handleServerFallback,
        cancelRecordingRef,
    });

    useEffect(() => {
        useServerEngineRef.current = useServerEngine;
    }, [useServerEngine]);

    useEffect(() => {
        isKaraokeRef.current = isKaraoke;
    }, [isKaraoke]);

    useEffect(() => {
        overlayTranscriptRef.current = overlayTranscript;
    }, [overlayTranscript]);

    const closeVoiceOverlay = useCallback(() => {
        clearDeferredServerSearch();
        cancelPendingRef.current = true;
        cancelRecordingRef.current = true;
        setVoiceOverlayOpen(false);
        setOverlayTranscript('');
        overlayTranscriptRef.current = '';
        stopListening();
    }, [clearDeferredServerSearch, stopListening]);

    const startVoiceSession = useCallback(() => {
        resetSessionFlags();
        setOverlayTranscript('');
        overlayTranscriptRef.current = '';
        setVoiceOverlayOpen(true);
        const uiLocale: UiLocale = locale === 'en' ? 'en' : 'vi';
        void prefetchCuratedVoiceCandidates(uiLocale);
        if (!isRecording && !isProcessing) {
            toggleListening();
        }
    }, [isProcessing, isRecording, locale, resetSessionFlags, toggleListening]);

    const handleVoiceMicPress = useCallback(() => {
        if (isProcessing) {
            return;
        }

        if (isRecording) {
            manualStopPendingRef.current = true;
            stopListening();
            return;
        }

        if (!voiceOverlayOpen) {
            startVoiceSession();
            return;
        }

        toggleListening();
    }, [
        isProcessing,
        isRecording,
        voiceOverlayOpen,
        startVoiceSession,
        stopListening,
        toggleListening,
    ]);

    useEffect(() => {
        if (!suspendWhen) {
            return;
        }

        clearDeferredServerSearch();
        cancelPendingRef.current = true;
        cancelRecordingRef.current = true;
        setVoiceOverlayOpen(false);
        setOverlayTranscript('');
        overlayTranscriptRef.current = '';
        stopListening();
    }, [clearDeferredServerSearch, stopListening, suspendWhen]);

    useEffect(() => {
        return () => {
            clearDeferredServerSearch();
            stopListening();
        };
    }, [clearDeferredServerSearch, stopListening]);

    return {
        isVoiceSupported,
        isRecording,
        isProcessing,
        voiceOverlayOpen,
        overlayTranscript,
        useServerEngine,
        startVoiceSession,
        closeVoiceOverlay,
        handleVoiceMicPress,
    };
}