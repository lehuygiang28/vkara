import { describe, expect, it } from 'vitest';

import {
    CREATOR_EMAIL,
    CREATOR_GITHUB_URL,
    CREATOR_HANDLE,
    CREATOR_LEGAL_NAME,
    buildCreatorPerson,
} from '@/lib/creator';

describe('creator metadata', () => {
    it('exposes stable public creator constants', () => {
        expect(CREATOR_HANDLE).toBe('@lehuygiang28');
        expect(CREATOR_GITHUB_URL).toBe('https://github.com/lehuygiang28');
        expect(CREATOR_LEGAL_NAME).toBe('Lê Huy Giang');
        expect(CREATOR_EMAIL).toBe('lehuygiang28@gmail.com');
    });

    it('builds structured person metadata for SEO', () => {
        expect(buildCreatorPerson()).toEqual({
            '@type': 'Person',
            name: CREATOR_LEGAL_NAME,
            alternateName: CREATOR_HANDLE,
            url: CREATOR_GITHUB_URL,
        });
    });
});