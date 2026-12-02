import { env } from '@/env';

/** Canonical site URL for metadata, manifest, and Open Graph. */
export function getSiteUrl(): URL {
    const fromEnv = env.NEXT_PUBLIC_APP_URL?.trim();
    if (fromEnv) {
        return new URL(fromEnv.endsWith('/') ? fromEnv : `${fromEnv}/`);
    }

    return new URL('http://localhost:3000/');
}
