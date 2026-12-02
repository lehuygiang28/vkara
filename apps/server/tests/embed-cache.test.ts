import { afterEach, describe, expect, it } from 'vitest';

import { videoIsEmbeddable } from '../src/embed';

const PLAYABLE = 'previewPlayabilityStatus"status":"OK"';

describe('videoIsEmbeddable', () => {
    const original = globalThis.fetch;

    afterEach(() => {
        globalThis.fetch = original;
    });

    it('asks the embed page once for the same video and origin', async () => {
        const calls: string[] = [];
        globalThis.fetch = (async (input: RequestInfo | URL) => {
            calls.push(String(input));
            return new Response(PLAYABLE, { status: 200 });
        }) as typeof fetch;

        expect(await videoIsEmbeddable('cache-me', 'http://localhost:3000')).toBe(true);
        expect(await videoIsEmbeddable('cache-me', 'http://localhost:3000')).toBe(true);
        expect(calls).toHaveLength(1);
    });
});
