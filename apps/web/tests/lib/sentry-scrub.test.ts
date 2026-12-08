import type { ErrorEvent } from '@sentry/nextjs';
import { describe, expect, it } from 'vitest';

import { scrubSentryEvent } from '@/lib/sentry/scrub';

describe('scrubSentryEvent', () => {
    it('redacts sensitive headers, cookies, request data, extras, and contexts', () => {
        const scrubbed = scrubSentryEvent({
            request: {
                headers: { authorization: 'secret', 'x-safe': 'ok' },
                cookies: { session: 'abc' },
                data: { password: 'hidden', roomId: '1234' },
            },
            extra: { joinToken: 'once' },
            contexts: {
                room: { password: 'secret', id: '1234' },
            },
        } as unknown as ErrorEvent);

        expect(scrubbed?.request?.headers).toEqual({
            authorization: '[Redacted]',
            'x-safe': 'ok',
        });
        expect(scrubbed?.request?.cookies).toEqual({ session: '[Redacted]' });
        expect(scrubbed?.request?.data).toEqual({ password: '[Redacted]', roomId: '1234' });
        expect(scrubbed?.extra).toEqual({ joinToken: '[Redacted]' });
        expect(scrubbed?.contexts?.room).toEqual({ password: '[Redacted]', id: '1234' });
    });
});