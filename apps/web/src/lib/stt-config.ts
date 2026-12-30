export const STT_MAX_AUDIO_BYTES = 12 * 1024 * 1024;
export const STT_TRANSCRIBE_TIMEOUT_MS = 120_000;
export const STT_MAX_PROMPT_PHRASES = 32;
export const STT_MAX_PROMPT_BYTES = 4 * 1024;

export function sttTranscribeUrl(baseUrl: string): string {
    const trimmed = baseUrl.replace(/\/$/, '');
    if (trimmed.endsWith('/v1/audio/transcriptions')) {
        return trimmed;
    }
    return `${trimmed}/v1/audio/transcriptions`;
}

export type SttTranscribeResponse = {
    text: string;
    language?: string;
    lidProb: number | null;
};

export function normalizeSttTranscribeResponse(payload: unknown): SttTranscribeResponse {
    if (typeof payload !== 'object' || payload === null) {
        throw new TypeError('Invalid STT transcribe payload');
    }
    const record = payload as Record<string, unknown>;
    if (typeof record.text !== 'string') {
        throw new TypeError('Invalid STT transcribe payload');
    }

    const language =
        typeof record.language === 'string' && record.language.trim()
            ? record.language.trim()
            : undefined;

    let lidProb: number | null = null;
    if ('lidProb' in record) {
        const value = record.lidProb;
        if (value === null) {
            lidProb = null;
        } else if (typeof value === 'number' && Number.isFinite(value)) {
            lidProb = value;
        }
    }

    if (language === undefined) {
        return { text: record.text, lidProb };
    }
    return { text: record.text, language, lidProb };
}