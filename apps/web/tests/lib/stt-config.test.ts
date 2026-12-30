import { describe, expect, it } from 'vitest';

import { sttTranscribeUrl } from '@/lib/stt-config';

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