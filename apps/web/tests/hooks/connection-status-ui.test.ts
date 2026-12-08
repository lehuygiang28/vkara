// @vitest-environment happy-dom
import type { ConnectionStatus } from '@vkara/room';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { useConnectionStatusUi } from '@/hooks/use-connection-status-ui';
import { useWebSocketStore } from '@/store/websocketStore';

it('hides short disconnects and keeps the status visible across a reconnect that does not stick', () => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    const root = createRoot(container);

    function Probe() {
        const { phase, visible, isConnecting } = useConnectionStatusUi();
        return `${phase}:${visible}:${isConnecting}`;
    }

    const status = (connectionStatus: ConnectionStatus) =>
        act(() => useWebSocketStore.setState({ connectionStatus }));
    const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

    try {
        status('OPEN');
        act(() => root.render(createElement(Probe)));
        status('CONNECTING');
        wait(499);
        status('OPEN');
        wait(800);
        expect(container.textContent).toBe('hidden:false:false');

        status('CONNECTING');
        wait(500);
        expect(container.textContent).toBe('connecting:true:true');
        status('CLOSED');
        expect(container.textContent).toBe('offline:true:false');
        status('OPEN');
        wait(799);
        expect(container.textContent).toBe('offline:true:false');
        status('CONNECTING');
        wait(1);
        expect(container.textContent).toBe('connecting:true:true');

        status('OPEN');
        wait(800);
        expect(container.textContent).toBe('hidden:false:false');
    } finally {
        act(() => root.unmount());
        useWebSocketStore.setState(useWebSocketStore.getInitialState());
        vi.useRealTimers();
        vi.unstubAllGlobals();
    }
});
