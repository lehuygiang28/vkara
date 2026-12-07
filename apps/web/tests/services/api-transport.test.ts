import { afterEach, expect, it, vi } from 'vitest';
import { apiGet, apiPost } from '@/services/client/api-client';

vi.mock('@/env', () => ({ env: { NEXT_PUBLIC_API_URL: 'https://api.example' } }));
afterEach(() => vi.unstubAllGlobals());

it('uses the configured origin for a blank override and forwards cancellation', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ online: true }));
    vi.stubGlobal('fetch', fetch);
    const { signal } = new AbortController();
    await expect(apiGet('/status', signal, { baseUrl: ' ' })).resolves.toEqual({ online: true });
    expect(fetch).toHaveBeenCalledWith('https://api.example/status', expect.objectContaining({ method: 'GET', signal }));
});

it('posts JSON to the chosen room service', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ accepted: true }));
    vi.stubGlobal('fetch', fetch);
    await expect(apiPost('join', { room: '1234' }, undefined, { baseUrl: '/proxy' })).resolves.toEqual({ accepted: true });
    expect(fetch).toHaveBeenCalledWith('/proxy/join', expect.objectContaining({
        method: 'POST', body: '{"room":"1234"}', headers: { 'Content-Type': 'application/json' },
    }));
});

it('rejects unsuccessful responses even when their bodies are valid JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({}, { status: 503 })));
    await expect(apiGet('/status')).rejects.toThrow(/503.*\/status/);
    await expect(apiPost('/join', {})).rejects.toThrow(/503.*\/join/);
});
