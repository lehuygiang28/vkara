// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

import {
    getSpeechRecognitionConstructor,
    isWebSpeechRecognitionSupported,
    localeToSpeechLanguage,
    localeToSpeechRecognitionLang,
} from '@/lib/speech-recognition';

describe('speech locale helpers', () => {
    it('maps known app locales', () => {
        expect(localeToSpeechLanguage('vi')).toBe('vi');
        expect(localeToSpeechLanguage('en')).toBe('en');
        expect(localeToSpeechRecognitionLang('vi')).toBe('vi-VN');
        expect(localeToSpeechRecognitionLang('en')).toBe('en-US');
    });

    it('defaults unknown locales to English', () => {
        expect(localeToSpeechLanguage('ja')).toBe('en');
        expect(localeToSpeechLanguage('fr')).toBe('en');
        expect(localeToSpeechRecognitionLang('de')).toBe('en-US');
        expect(localeToSpeechRecognitionLang('fr')).toBe('en-US');
    });
});

describe('getSpeechRecognitionConstructor', () => {
    it('returns the browser constructor when present', () => {
        const MockRecognition = class {} as new () => SpeechRecognition;
        vi.stubGlobal('window', {
            SpeechRecognition: MockRecognition,
            webkitSpeechRecognition: undefined,
        });
        expect(getSpeechRecognitionConstructor()).toBe(MockRecognition);
        vi.unstubAllGlobals();
    });

    it('falls back to webkitSpeechRecognition', () => {
        const MockRecognition = class {} as new () => SpeechRecognition;
        vi.stubGlobal('window', {
            SpeechRecognition: undefined,
            webkitSpeechRecognition: MockRecognition,
        });
        expect(getSpeechRecognitionConstructor()).toBe(MockRecognition);
        vi.unstubAllGlobals();
    });
});

describe('isWebSpeechRecognitionSupported', () => {
    it('is false without a browser constructor', () => {
        vi.stubGlobal('window', {});
        expect(isWebSpeechRecognitionSupported()).toBe(false);
        vi.unstubAllGlobals();
    });

    it('is true when SpeechRecognition exists', () => {
        vi.stubGlobal('window', { SpeechRecognition: class {} });
        expect(isWebSpeechRecognitionSupported()).toBe(true);
        vi.unstubAllGlobals();
    });
});
