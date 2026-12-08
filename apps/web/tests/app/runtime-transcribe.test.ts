import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { POST } from '@/app/api/speech/transcribe/route';
import { GET as speechStatus } from '@/app/api/speech/status/route';

const env = vi.hoisted(() => ({ WHISPER_URL: undefined as string | undefined, HF_TOKEN: '' }));
vi.mock('@/env', () => ({ env }));

const upstream = vi.fn<typeof fetch>();

beforeEach(() => {
    env.WHISPER_URL = 'https://whisper.invalid/';
    env.HF_TOKEN = '';
    upstream.mockReset();
    vi.stubGlobal('fetch', upstream);
});
afterEach(() => vi.unstubAllGlobals());

function upload(file?: File | string, language?: string) {
    const body = new FormData();
    if (file !== undefined) body.set('file', file);
    if (language !== undefined) body.set('language', language);
    return new Request('http://localhost/api/speech/transcribe', { method: 'POST', body });
}

const audio = () => new File(['audio bytes'], 'voice.webm', { type: 'audio/webm' });

it.each([undefined, '  ', ' https://whisper.invalid/ '])(
    'advertises only a configured speech backend (%s)',
    async (url) => {
        env.WHISPER_URL = url;
        const response = speechStatus();
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ whisperAvailable: Boolean(url?.trim()) });
        expect(upstream).not.toHaveBeenCalled();
    },
);

it('returns 503 before reading the request when transcription is not configured', async () => {
    env.WHISPER_URL = '  ';
    const request = new Request('http://localhost/api/speech/transcribe', {
        method: 'POST',
        body: 'not multipart',
    });
    const response = await POST(request);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Whisper is not configured' });
    expect(request.bodyUsed).toBe(false);
    expect(upstream).not.toHaveBeenCalled();
});

it.each(['absent', 'text field', 'empty file'])(
    'rejects an %s upload without contacting Whisper',
    async (kind) => {
        const file =
            kind === 'absent'
                ? undefined
                : kind === 'text field'
                  ? 'audio'
                  : new File([], 'empty.webm');
        const response = await POST(upload(file));
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ error: 'Missing audio file' });
        expect(upstream).not.toHaveBeenCalled();
    },
);

it('rejects an upload one byte over the 12 MiB limit before contacting Whisper', async () => {
    const response = await POST(
        upload(new File([new Uint8Array(12 * 1024 * 1024 + 1)], 'large.webm')),
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'Audio file is too large' });
    expect(upstream).not.toHaveBeenCalled();
});

it.each([
    {
        url: ' https://whisper.invalid/ ',
        token: ' test-token ',
        language: ' vi ',
        auth: 'Bearer test-token',
        sentLanguage: 'vi',
    },
    {
        url: 'https://whisper.invalid/v1/audio/transcriptions/',
        token: '  ',
        language: '  ',
        auth: null,
        sentLanguage: null,
    },
])(
    'forwards multipart audio to the transcription endpoint ($url)',
    async ({ url, token, language, auth, sentLanguage }) => {
        env.WHISPER_URL = url;
        env.HF_TOKEN = token;
        upstream.mockResolvedValue(Response.json({ text: 'hello karaoke' }));

        const response = await POST(upload(audio(), language));
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ text: 'hello karaoke' });
        expect(upstream).toHaveBeenCalledTimes(1);
        const call = upstream.mock.calls[0];
        if (!call) throw new Error('Expected a transcription request');
        const forwarded = new Request(...call);
        expect(forwarded.url).toBe('https://whisper.invalid/v1/audio/transcriptions');
        expect(forwarded.method).toBe('POST');
        expect(forwarded.headers.get('Authorization')).toBe(auth);
        const form = await forwarded.formData();
        expect(form.get('language')).toBe(sentLanguage);
        const file = form.get('file');
        if (!(file instanceof File)) throw new Error('Expected a multipart file');
        expect(file.name).toBe('voice.webm');
        expect(file.type).toBe('audio/webm');
        expect(await file.text()).toBe('audio bytes');
    },
);

it.each([
    {
        body: 'try later',
        upstreamStatus: 429,
        statusText: 'Too Many Requests',
        status: 429,
        error: 'try later',
    },
    {
        body: '',
        upstreamStatus: 503,
        statusText: 'Service Unavailable',
        status: 503,
        error: 'Service Unavailable',
    },
    {
        body: 'not JSON',
        upstreamStatus: 200,
        statusText: 'OK',
        status: 502,
        error: 'Invalid upstream response',
    },
])(
    'returns $status for Whisper $upstreamStatus ($error)',
    async ({ body, upstreamStatus, statusText, status, error }) => {
        upstream.mockResolvedValue(new Response(body, { status: upstreamStatus, statusText }));
        const response = await POST(upload(audio()));
        expect(response.status).toBe(status);
        expect(await response.json()).toEqual({ error });
    },
);

it.each([
    { rejection: new Error('offline'), error: 'offline' },
    { rejection: 'offline', error: 'Upstream request failed' },
])('maps network failures to a 502 ($error)', async ({ rejection, error }) => {
    upstream.mockRejectedValue(rejection);
    const response = await POST(upload(audio()));
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error });
});
