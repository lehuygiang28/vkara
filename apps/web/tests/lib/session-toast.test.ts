import { beforeEach, describe, expect, it, vi } from 'vitest';

const toast = vi.fn();
const connectionStatus = vi.hoisted(() => ({ value: 'OPEN' as string }));

vi.mock('@/hooks/use-toast', () => ({ toast: (input: unknown) => toast(input) }));
vi.mock('@/store/websocketStore', () => ({
    useWebSocketStore: { getState: () => ({ connectionStatus: connectionStatus.value }) },
}));

import {
    isWebSocketOpen,
    SESSION_NOT_READY_TOAST_ID,
    toastSessionNotReady,
} from '@/lib/session-toast';

describe('session toast', () => {
    beforeEach(() => {
        connectionStatus.value = 'OPEN';
        toast.mockClear();
    });

    it('detects an open websocket', () => {
        connectionStatus.value = 'OPEN';
        expect(isWebSocketOpen()).toBe(true);
        connectionStatus.value = 'CONNECTING';
        expect(isWebSocketOpen()).toBe(false);
    });

    it('shows a session-not-ready toast only while connected', () => {
        toastSessionNotReady({ title: 'Wait', description: 'Joining room' });
        expect(toast).toHaveBeenCalledWith({
            id: SESSION_NOT_READY_TOAST_ID,
            title: 'Wait',
            description: 'Joining room',
            variant: 'error',
        });

        toast.mockClear();
        connectionStatus.value = 'CLOSED';
        toastSessionNotReady({ title: 'Wait', description: 'Joining room' });
        expect(toast).not.toHaveBeenCalled();
    });
});