import { describe, expect, it } from 'vitest';

import { clientIp } from '../src/client-ip';

describe('clientIp', () => {
    it('prefers the edge address over a forwarded list', () => {
        expect(
            clientIp({
                cfConnectingIp: '203.0.113.8',
                forwardedFor: '198.51.100.4, 203.0.113.8',
            }),
        ).toBe('203.0.113.8');
    });

    it('uses the first forwarded address', () => {
        expect(clientIp({ forwardedFor: ' 198.51.100.4 , 203.0.113.8 ' })).toBe('198.51.100.4');
    });

    it('falls back to the socket address and then local', () => {
        expect(clientIp({ socketAddress: '127.0.0.1' })).toBe('127.0.0.1');
        expect(clientIp({})).toBe('local');
    });
});
