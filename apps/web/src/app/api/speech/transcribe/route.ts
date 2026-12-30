import { NextResponse } from 'next/server';

import { env } from '@/env';
import {
    STT_MAX_AUDIO_BYTES,
    STT_MAX_PROMPT_BYTES,
    STT_MAX_PROMPT_PHRASES,
    STT_TRANSCRIBE_TIMEOUT_MS,
    sttTranscribeUrl,
} from '@/lib/stt-config';

function splitPromptPhrases(prompt: string): string[] {
    return prompt
        .split(/\r?\n|\|/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, STT_MAX_PROMPT_PHRASES);
}

export async function POST(request: Request) {
    const sttUrl = env.STT_URL?.trim();
    if (!sttUrl) {
        return NextResponse.json({ error: 'Server STT is not configured' }, { status: 503 });
    }

    let incoming: FormData;
    try {
        incoming = await request.formData();
    } catch {
        return NextResponse.json({ error: 'Invalid multipart body' }, { status: 400 });
    }
    const file = incoming.get('file');
    if (!(file instanceof File) || file.size === 0) {
        return NextResponse.json({ error: 'Missing audio file' }, { status: 400 });
    }

    if (file.size > STT_MAX_AUDIO_BYTES) {
        return NextResponse.json({ error: 'Audio file is too large' }, { status: 413 });
    }

    const language = incoming.get('language');
    const prompt = incoming.get('prompt');

    const upstream = new FormData();
    upstream.append('file', file, file.name || 'recording.webm');
    if (typeof language === 'string' && language.trim()) {
        upstream.append('language', language.trim());
    }
    if (typeof prompt === 'string' && prompt.trim()) {
        const trimmed = prompt.trim();
        if (new TextEncoder().encode(trimmed).length > STT_MAX_PROMPT_BYTES) {
            return NextResponse.json({ error: 'Prompt is too long' }, { status: 400 });
        }
        const phrases = splitPromptPhrases(trimmed);
        if (phrases.length > 0) {
            upstream.append('prompt', phrases.join('\n'));
        }
    }

    const headers = new Headers();
    const apiKey = env.STT_API_KEY?.trim();
    if (apiKey) {
        headers.set('X-STT-API-Key', apiKey);
    }
    const hfToken = env.HF_TOKEN?.trim();
    if (hfToken) {
        headers.set('Authorization', `Bearer ${hfToken}`);
    }

    let upstreamResponse: Response;
    try {
        upstreamResponse = await fetch(sttTranscribeUrl(sttUrl), {
            method: 'POST',
            headers,
            body: upstream,
            signal: AbortSignal.timeout(STT_TRANSCRIBE_TIMEOUT_MS),
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Upstream request failed';
        return NextResponse.json({ error: message }, { status: 502 });
    }

    const responseText = await upstreamResponse.text();
    if (!upstreamResponse.ok) {
        return NextResponse.json(
            { error: responseText || upstreamResponse.statusText },
            { status: upstreamResponse.status },
        );
    }

    try {
        return NextResponse.json(
            JSON.parse(responseText) as {
                text: string;
                language?: string;
                lidProb?: number | null;
            },
        );
    } catch {
        return NextResponse.json({ error: 'Invalid upstream response' }, { status: 502 });
    }
}