import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
    RateLimitedError,
    SESSION_CREATE_PER_MIN,
    WS_MINT_PER_ROOM_MIN,
    assertSessionCreateBudget,
    assertWsMintBudget,
    assertWsResumeBudget,
} from '@/modules/url-commands/http-guardrails';
import { redis } from '@/redis';
import { offlineRedis } from '../../integration/runtime-fixtures';

vi.mock('@/redis', async () => ({
    redis: (await import('../../integration/runtime-fixtures')).offlineRedis,
}));

beforeEach(() => {
    vi.useFakeTimers();
    offlineRedis.reset();
});
afterEach(() => vi.useRealTimers());

it.each([
    [
        'HTTP session creation',
        (key: string) => assertSessionCreateBudget(redis, key),
        SESSION_CREATE_PER_MIN,
    ],
    ['WS invite issuance', (key: string) => assertWsMintBudget(redis, key), WS_MINT_PER_ROOM_MIN],
    ['WS reconnects', (key: string) => assertWsResumeBudget(redis, key), 10],
])(
    'limits %s per minute, independently by key, and restores access after the window',
    async (_label, check, limit) => {
        for (let i = 0; i < limit; i++) await check('4821');
        await expect(check('4821')).rejects.toBeInstanceOf(RateLimitedError);
        await expect(check('6789')).resolves.toBeUndefined();
        vi.advanceTimersByTime(60_000);
        await expect(check('4821')).resolves.toBeUndefined();
    },
);
