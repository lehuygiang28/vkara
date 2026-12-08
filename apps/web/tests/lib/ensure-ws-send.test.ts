import type { RawClientMessage } from '@vkara/room';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    connectionStatus: 'OPEN' as string,
    connect: vi.fn(),
    sendMessage: vi.fn(),
}));

vi.mock('@/store/websocketStore', () => ({
    useWebSocketStore: { getState: () => state },
}));

import { ensureConnectedAndSend } from '@/lib/ensure-ws-send';

describe('ensureConnectedAndSend', () => {
    beforeEach(() => {
        state.connectionStatus = 'OPEN';
        state.connect.mockClear();
        state.sendMessage.mockClear();
    });

    it('sends immediately when the socket is already open', () => {
        const message: RawClientMessage = { type: 'ping' };
        ensureConnectedAndSend(message);

        expect(state.connect).not.toHaveBeenCalled();
        expect(state.sendMessage).toHaveBeenCalledWith(message);
    });

    it('connects before sending when the socket is not open', () => {
        state.connectionStatus = 'CONNECTING';
        const message: RawClientMessage = { type: 'ping' };
        ensureConnectedAndSend(message);

        expect(state.connect).toHaveBeenCalledOnce();
        expect(state.sendMessage).toHaveBeenCalledOnce();
        expect(state.sendMessage).toHaveBeenCalledWith(message);
        const connectOrder = state.connect.mock.invocationCallOrder[0];
        const sendOrder = state.sendMessage.mock.invocationCallOrder[0];
        expect(connectOrder).toBeLessThan(sendOrder);
    });
});