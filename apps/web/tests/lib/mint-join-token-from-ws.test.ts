import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mintJoinTokenFromWs } from '@/lib/mint-join-token-from-ws';
import { useWebSocketStore as ws } from '@/store/websocketStore';

const old = { type: 'joinTokenMinted', roomId: '1234', joinToken: 'old', exp: 123 } as const;

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    ws.setState({ lastMessage: old });
});
afterEach(() => {
    ws.setState({ lastMessage: null });
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it('requests a new invite and ignores the cached token and unrelated traffic', async () => {
    const send = vi.fn();
    const result = mintJoinTokenFromWs(send);
    expect(send).toHaveBeenCalledWith({ type: 'mintJoinToken' });
    ws.setState({ lastMessage: old });
    ws.setState({ lastMessage: { type: 'pong' } });
    ws.setState({ lastMessage: { ...old, joinToken: 'fresh' } });
    await expect(result).resolves.toBe('fresh');
});

it('returns no invite when the room does not reply before the deadline', async () => {
    const result = mintJoinTokenFromWs(vi.fn(), 50);
    vi.advanceTimersByTime(50);
    ws.setState({ lastMessage: { ...old, joinToken: 'late' } });
    await expect(result).resolves.toBeUndefined();
});
