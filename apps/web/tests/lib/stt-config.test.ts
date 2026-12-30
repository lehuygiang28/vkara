import { describe, expect, it } from 'vitest';

import { normalizeSttTranscribeResponse, sttTranscribeUrl } from '@/lib/stt-config';

describe('sttTranscribeUrl', () => {
    it('appends the OpenAI path when the base URL omits it', () => {
        expect(sttTranscribeUrl('https://stt.example/')).toBe(
            'https://stt.example/v1/audio/transcriptions',
        );
    });

    it('leaves URLs that already target the transcription route unchanged', () => {
        expect(sttTranscribeUrl('https://stt.example/v1/audio/transcriptions')).toBe(
            'https://stt.example/v1/audio/transcriptions',
        );
    });
});

describe('normalizeSttTranscribeResponse', () => {
    it('fills lidProb with null when upstream omits it', () => {
        expect(normalizeSttTranscribeResponse({ text: 'hello' })).toEqual({
            text: 'hello',
            lidProb: null,
        });
    });

    it('preserves explicit lidProb null and numeric confidence', () => {
        expect(
            normalizeSttTranscribeResponse({ text: 'xin chao', language: 'vi', lidProb: null }),
        ).toEqual({ text: 'xin chao', language: 'vi', lidProb: null });
        expect(
            normalizeSttTranscribeResponse({ text: 'hola', language: 'es', lidProb: 0.82 }),
        ).toEqual({ text: 'hola', language: 'es', lidProb: 0.82 });
    });

    it('trims language and treats blank language as absent', () => {
        expect(normalizeSttTranscribeResponse({ text: 'ok', language: ' en ' })).toEqual({
            text: 'ok',
            language: 'en',
            lidProb: null,
        });
        expect(normalizeSttTranscribeResponse({ text: 'ok', language: '  ' })).toEqual({
            text: 'ok',
            lidProb: null,
        });
    });

    it('ignores invalid lidProb values', () => {
        expect(
            normalizeSttTranscribeResponse({ text: 'ok', lidProb: Number.NaN }),
        ).toEqual({ text: 'ok', lidProb: null });
        expect(normalizeSttTranscribeResponse({ text: 'ok', lidProb: 'high' })).toEqual({
            text: 'ok',
            lidProb: null,
        });
    });

    it('rejects malformed payloads', () => {
        expect(() => normalizeSttTranscribeResponse(null)).toThrow(TypeError);
        expect(() => normalizeSttTranscribeResponse({ language: 'vi' })).toThrow(TypeError);
        expect(() => normalizeSttTranscribeResponse({ text: 42 })).toThrow(TypeError);
    });
});