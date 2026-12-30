import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { POST } from '@/app/api/speech/transcribe/route';
import { GET as speechStatus } from '@/app/api/speech/status/route';

const env = vi.hoisted(() => ({
    STT_URL: undefined as string | undefined,
    STT_API_KEY: undefined as string | undefined,
    HF_TOKEN: '',
}));
vi.mock('@/env', () => ({ env }));

const upstream = vi.fn<typeof fetch>();

beforeEach(() => {
    env.STT_URL = 'https://stt.invalid/';
    env.STT_API_KEY = '';
    env.HF_TOKEN = '';
    upstream.mockReset();
    vi.stubGlobal('fetch', upstream);
});
afterEach(() => vi.unstubAllGlobals());

function upload(file?: File | string, language?: string, prompt?: string) {
    const body = new FormData();
    if (file !== undefined) body.set('file', file);
    if (language !== undefined) body.set('language', language);
    if (prompt !== undefined) body.set('prompt', prompt);
    return new Request('http://localhost/api/speech/transcribe', { method: 'POST', body });
}

const audio = () => new File(['audio bytes'], 'voice.webm', { type: 'audio/webm' });

it.each([undefined, '  ', ' https://stt.invalid/ '])(
    'advertises only a configured speech backend (%s)',
    async (url) => {
        env.STT_URL = url;
        const response = speechStatus();
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ sttAvailable: Boolean(url?.trim()) });
        expect(upstream).not.toHaveBeenCalled();
    },
);

it('returns 400 when the request body is not valid multipart', async () => {
    env.STT_URL = 'https://stt.invalid/';
    const request = new Request('http://localhost/api/speech/transcribe', {
        method: 'POST',
        body: 'not multipart',
        headers: { 'Content-Type': 'multipart/form-data; boundary=bad' },
    });
    const response = await POST(request);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Invalid multipart body' });
    expect(upstream).not.toHaveBeenCalled();
});

it('returns 503 before reading the request when transcription is not configured', async () => {
    env.STT_URL = '  ';
    const request = new Request('http://localhost/api/speech/transcribe', {
        method: 'POST',
        body: 'not multipart',
    });
    const response = await POST(request);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Server STT is not configured' });
    expect(request.bodyUsed).toBe(false);
    expect(upstream).not.toHaveBeenCalled();
});

it.each(['absent', 'text field', 'empty file'])(
    'rejects an %s upload without contacting the STT service',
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

it('rejects an upload one byte over the 12 MiB limit before contacting the STT service', async () => {
    const response = await POST(
        upload(new File([new Uint8Array(12 * 1024 * 1024 + 1)], 'large.webm')),
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'Audio file is too large' });
    expect(upstream).not.toHaveBeenCalled();
});

it.each([
    {
        url: ' https://stt.invalid/ ',
        sttApiKey: ' test-stt-key ',
        hfToken: ' test-token ',
        language: ' vi ',
        sttAuth: 'test-stt-key',
        hfAuth: 'Bearer test-token',
        sentLanguage: 'vi',
    },
    {
        url: 'https://stt.invalid/v1/audio/transcriptions/',
        sttApiKey: '  ',
        hfToken: '  ',
        language: '  ',
        sttAuth: null,
        hfAuth: null,
        sentLanguage: null,
    },
])(
    'forwards multipart audio to the transcription endpoint ($url)',
    async ({ url, sttApiKey, hfToken, language, sttAuth, hfAuth, sentLanguage }) => {
        env.STT_URL = url;
        env.STT_API_KEY = sttApiKey;
        env.HF_TOKEN = hfToken;
        upstream.mockResolvedValue(
            Response.json({ text: 'hello karaoke', language: 'en', lidProb: 0.88 }),
        );

        const response = await POST(upload(audio(), language));
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
            text: 'hello karaoke',
            language: 'en',
            lidProb: 0.88,
        });
        expect(upstream).toHaveBeenCalledTimes(1);
        const call = upstream.mock.calls[0];
        if (!call) throw new Error('Expected a transcription request');
        const forwarded = new Request(...call);
        expect(forwarded.url).toBe('https://stt.invalid/v1/audio/transcriptions');
        expect(forwarded.method).toBe('POST');
        expect(forwarded.headers.get('X-STT-API-Key')).toBe(sttAuth);
        expect(forwarded.headers.get('Authorization')).toBe(hfAuth);
        const form = await forwarded.formData();
        expect(form.get('language')).toBe(sentLanguage);
        const file = form.get('file');
        if (!(file instanceof File)) throw new Error('Expected a multipart file');
        expect(file.name).toBe('voice.webm');
        expect(file.type).toBe('audio/webm');
        expect(await file.text()).toBe('audio bytes');
    },
);

it('rejects prompts larger than 4 KiB before contacting the STT service', async () => {
    const response = await POST(upload(audio(), 'en', 'x'.repeat(4 * 1024 + 1)));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Prompt is too long' });
    expect(upstream).not.toHaveBeenCalled();
});

it('does not forward a whitespace-only language field', async () => {
    upstream.mockResolvedValue(Response.json({ text: 'ok' }));
    await POST(upload(audio(), '   '));
    const form = await new Request(...(upstream.mock.calls[0] ?? [])).formData();
    expect(form.has('language')).toBe(false);
});

it('returns lidProb null when upstream omits language metadata', async () => {
    upstream.mockResolvedValue(Response.json({ text: 'only text' }));
    const response = await POST(upload(audio(), 'vi'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: 'only text', lidProb: null });
});

it('returns 502 when upstream JSON is not a transcribe payload', async () => {
    upstream.mockResolvedValue(Response.json({ language: 'vi' }));
    const response = await POST(upload(audio()));
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'Invalid upstream response' });
});

it('drops a prompt that normalizes to empty phrases', async () => {
    upstream.mockResolvedValue(Response.json({ text: 'ok' }));
    const response = await POST(upload(audio(), 'vi', '  \n| '));
    expect(response.status).toBe(200);
    const call = upstream.mock.calls[0];
    if (!call) throw new Error('Expected upstream call');
    const form = await new Request(...call).formData();
    expect(form.has('prompt')).toBe(false);
});

it('passes through upstream language metadata when present', async () => {
    upstream.mockResolvedValue(
        Response.json({ text: 'hola', language: 'es', lidProb: null }),
    );
    const response = await POST(upload(audio(), 'es'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: 'hola', language: 'es', lidProb: null });
});

it('forwards and normalizes prompt phrases to the STT service', async () => {
    upstream.mockResolvedValue(Response.json({ text: 'ok' }));
    const prompt = ['  Blue Moon  ', 'duplicate', 'duplicate'].join('\n');
    const response = await POST(upload(audio(), 'vi', prompt));
    expect(response.status).toBe(200);
    const call = upstream.mock.calls[0];
    if (!call) throw new Error('Expected a transcription request');
    const form = await new Request(...call).formData();
    const forwardedPrompt = form.get('prompt');
    expect(typeof forwardedPrompt).toBe('string');
    expect(String(forwardedPrompt).replaceAll('\r\n', '\n')).toBe(
        ['Blue Moon', 'duplicate', 'duplicate'].join('\n'),
    );
});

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
    'returns $status for STT upstream $upstreamStatus ($error)',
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