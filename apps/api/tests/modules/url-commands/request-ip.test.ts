import { expect, it } from 'vitest';
import { getRequestIp, readBearerToken } from '@/modules/url-commands/request-ip';

const request = (headers: Record<string, string>) => new Request('https://api.example.test/', { headers });

it('uses the first forwarded address, not the proxy address', () => {
    expect(getRequestIp(request({ 'X-Forwarded-For': '2001:db8::10, 192.0.2.2' }))).toBe('2001:db8::10');
    expect(getRequestIp(request({ 'X-Forwarded-For': ', 192.0.2.2' }), '127.0.0.1')).toBe('127.0.0.1');
    expect(getRequestIp(request({}))).toBe('0.0.0.0');
});

it('accepts case-insensitive bearer credentials but not other schemes or empty tokens', () => {
    expect(readBearerToken(request({ Authorization: 'bEaReR   Session-AbC' }))).toBe('Session-AbC');
    for (const authorization of ['Basic abc', 'Bearer', 'BearerExtra abc']) {
        expect(readBearerToken(request({ authorization }))).toBeUndefined();
    }
    expect(readBearerToken(request({}))).toBeUndefined();
});
