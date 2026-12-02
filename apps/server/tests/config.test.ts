import { describe, expect, it } from 'vitest';

import { experimentsEnabledFromEnv } from '../src/config';

describe('experimentsEnabledFromEnv', () => {
    it('stays off when the flag is missing', () => {
        expect(experimentsEnabledFromEnv(undefined)).toBe(false);
        expect(experimentsEnabledFromEnv('')).toBe(false);
        expect(experimentsEnabledFromEnv('no')).toBe(false);
    });

    it('turns on for the accepted flag values', () => {
        expect(experimentsEnabledFromEnv('1')).toBe(true);
        expect(experimentsEnabledFromEnv('true')).toBe(true);
        expect(experimentsEnabledFromEnv(' YES ')).toBe(true);
    });
});
