import { beforeEach, expect, it, vi } from 'vitest';
import { getSiteUrl } from '@/lib/site-url';

const env = vi.hoisted((): { NEXT_PUBLIC_APP_URL?: string; VERCEL_URL?: string } => ({}));
vi.mock('@/env', () => ({ env }));

beforeEach(() => {
    delete env.NEXT_PUBLIC_APP_URL;
    delete env.VERCEL_URL;
});

it.each([' https://karaoke.example/base ', 'https://karaoke.example/base/'])(
    'normalizes explicit canonical base %s before using the deployment hostname',
    (value) => {
        env.NEXT_PUBLIC_APP_URL = value;
        env.VERCEL_URL = 'preview.vercel.app';
        expect(new URL('tv', getSiteUrl()).href).toBe('https://karaoke.example/base/tv');
    },
);

it('uses the Vercel hostname over localhost when the explicit URL is blank', () => {
    env.NEXT_PUBLIC_APP_URL = '  ';
    env.VERCEL_URL = ' preview.vercel.app ';
    expect(getSiteUrl().href).toBe('https://preview.vercel.app/');
    env.VERCEL_URL = ' ';
    expect(getSiteUrl().href).toBe('http://localhost:3000/');
});
