import { NextRequest, NextResponse } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';
import { LOCALE_COOKIE_NAME } from '@/lib/locale-path';
import middleware from '@/middleware';

const { env } = vi.hoisted(() => ({ env: { VKARA_AIO: '0' } }));
vi.mock('@/env', () => ({ env }));
vi.mock('@sentry/nextjs', () => ({ wrapMiddlewareWithSentry: (fn: unknown) => fn }));

async function route(path: string, headers?: HeadersInit) {
    const request = new NextRequest(`https://kara.test${path}`, { headers });
    return await middleware(request) as NextResponse;
}

afterEach(() => { env.VKARA_AIO = '0'; });

it.each([['/vi', '/'], ['/vi/room?join=abc', '/room?join=abc']])('canonicalizes %s', async (path, target) => {
    const response = await route(path);
    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe(`https://kara.test${target}`);
    expect(response.cookies.get(LOCALE_COOKIE_NAME)).toMatchObject({ value: 'vi', path: '/', sameSite: 'strict' });
});

it.each(['/tv', '/tv/room?join=abc'])('rewrites %s without redirecting the TV', async path => {
    const response = await route(path);
    expect(response.headers.get('x-middleware-rewrite')).toBe(`https://kara.test/vi${path}`);
    expect(response.cookies.get(LOCALE_COOKIE_NAME)?.value).toBe('vi');
});

it('passes English routes through without locale negotiation', async () => {
    const response = await route('/en/tv');
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.cookies.get(LOCALE_COOKIE_NAME)?.value).toBe('en');
});

it.each([['rsc', '1'], ['purpose', 'prefetch'], ['x-middleware-subrequest', '1']])('delegates internal %s requests', async (key, value) => {
    const response = await route('/vi/room', { [key]: value });
    expect(response.headers.has('location')).toBe(false);
});

it('leaves legacy canonicalization to the edge in AIO mode', async () => {
    env.VKARA_AIO = '1';
    expect((await route('/vi')).headers.has('location')).toBe(false);
});

it('uses the default locale at root and on unprefixed routes despite browser preference', async () => {
    expect((await route('/')).cookies.get(LOCALE_COOKIE_NAME)?.value).toBe('vi');
    expect((await route('/video', { 'accept-language': 'en' })).headers.get('x-middleware-rewrite')).toBe('https://kara.test/vi/video');
});
