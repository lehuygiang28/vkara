import { describe, expect, it } from 'vitest';

import {
    getSpeechRecognitionConstructor,
    localeToSpeechLanguage,
    localeToSpeechRecognitionLang,
} from '@/lib/speech-recognition';

describe('getSpeechRecognitionConstructor (node)', () => {
    it('is undefined without a browser global', () => {
        expect(getSpeechRecognitionConstructor()).toBeUndefined();
    });
});

describe('locale helpers (node)', () => {
    it('covers each supported locale branch', () => {
        expect(localeToSpeechLanguage('en')).toBe('en');
        expect(localeToSpeechRecognitionLang('vi')).toBe('vi-VN');
        expect(localeToSpeechLanguage('zh')).toBe('en');
        expect(localeToSpeechRecognitionLang('zh')).toBe('en-US');
    });
});