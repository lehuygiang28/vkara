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