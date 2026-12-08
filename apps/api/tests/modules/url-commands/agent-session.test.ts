import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { generateOnceToken } from '@vkara/url-commands';

import {
    AGENT_SESSION_ABSOLUTE_TTL_MS,
    AGENT_SESSION_IDLE_TTL_SECONDS,
    MAX_SESSIONS_PER_ROOM,
    agentSessionKey,
    createAgentSession,
    deleteAgentSession,
    loadAgentSession,
    touchAgentSession,
} from '@/modules/url-commands/agent-session';
import { redis } from '@/redis';
import {
    consumeHttpOnce,
    httpOnceExists,
    HTTP_ONCE_TTL_SECONDS,
} from '@/modules/url-commands/http-once';
import { offlineRedis } from '../../integration/runtime-fixtures';

vi.mock('@/redis', async () => ({
    redis: (await import('../../integration/runtime-fixtures')).offlineRedis,
}));

const record = { roomId: '4821', displayName: 'Queue assistant', deviceId: 'agent-fixture' };

beforeEach(() => offlineRedis.reset());
afterEach(() => vi.useRealTimers());

it('refreshes an active session until the absolute lifetime and frees its room and IP slots on expiry', async () => {
    vi.useFakeTimers();
    const started = Date.now();
    const ip = '192.0.2.5';
    const { sessionToken, exp } = await createAgentSession(redis, { ...record, ip });
    expect(exp).toBe(Math.floor(started / 1000) + AGENT_SESSION_IDLE_TTL_SECONDS);
    const interval = (AGENT_SESSION_IDLE_TTL_SECONDS - 1) * 1000;
    for (let elapsed = interval; elapsed < AGENT_SESSION_ABSOLUTE_TTL_MS; elapsed += interval) {
        vi.setSystemTime(started + elapsed);
        expect(await touchAgentSession(redis, sessionToken)).toBe(true);
    }
    vi.setSystemTime(started + AGENT_SESSION_ABSOLUTE_TTL_MS + 1);
    expect(await loadAgentSession(redis, sessionToken)).toBeNull();
    expect(await touchAgentSession(redis, sessionToken)).toBe(false);
    expect(await offlineRedis.get(agentSessionKey(sessionToken))).toBeNull();
    expect(await offlineRedis.scard(`agent-sessions:room:${record.roomId}`)).toBe(0);
    expect(await offlineRedis.scard(`agent-sessions:ip:${ip}`)).toBe(0);
});

it('enforces the room cap across clients and allows admission after deletion', async () => {
    const tokens: string[] = [];
    for (let i = 0; i < MAX_SESSIONS_PER_ROOM; i++) {
        const { sessionToken } = await createAgentSession(redis, {
            ...record,
            deviceId: `agent-${i}`,
        });
        tokens.push(sessionToken);
    }
    await expect(createAgentSession(redis, record)).rejects.toMatchObject({
        name: 'SessionCapError',
    });
    const [firstToken] = tokens;
    if (!firstToken) throw new Error('No session available');
    expect(await touchAgentSession(redis, firstToken)).toBe(true);
    await deleteAgentSession(redis, firstToken);
    await deleteAgentSession(redis, firstToken);
    expect(await loadAgentSession(redis, firstToken)).toBeNull();
    const { sessionToken } = await createAgentSession(redis, record);
    expect(await loadAgentSession(redis, sessionToken)).toMatchObject(record);
});

it('declines corrupt cached records and rejects invalid room IDs before allocation', async () => {
    const key = agentSessionKey('invalid-fixture');
    await offlineRedis.set(key, '{');
    expect(await loadAgentSession(redis, 'invalid-fixture')).toBeNull();
    await expect(createAgentSession(redis, { ...record, roomId: 'invalid' })).rejects.toThrow(
        'invalid roomId',
    );
    expect(await offlineRedis.scard('agent-sessions:room:invalid')).toBe(0);
});

it('only stores valid one-shot tokens and lets their short-lived marker expire', async () => {
    vi.useFakeTimers();
    const token = generateOnceToken();
    expect(await consumeHttpOnce(redis, 'invalid', token)).toBe(false);
    expect(await consumeHttpOnce(redis, record.roomId, 'invalid')).toBe(false);
    expect(await httpOnceExists(redis, record.roomId, token)).toBe(false);
    expect(await consumeHttpOnce(redis, record.roomId, token)).toBe(true);
    expect(await httpOnceExists(redis, record.roomId, token)).toBe(true);
    expect(await consumeHttpOnce(redis, record.roomId, token)).toBe(false);
    vi.advanceTimersByTime(HTTP_ONCE_TTL_SECONDS * 1000);
    expect(await httpOnceExists(redis, record.roomId, token)).toBe(false);
});
