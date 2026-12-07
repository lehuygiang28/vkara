import { describe, expect, it } from 'vitest';

import { captureUnexpected } from '@/sentry';

describe('captureUnexpected', () => {
    it('is a safe no-op when Sentry is not initialized', () => {
        expect(
            captureUnexpected(new Error('offline'), {
                tags: { area: 'test' },
            }),
        ).toBeUndefined();
    });
});
