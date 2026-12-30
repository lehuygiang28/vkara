// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useSttAvailable } from '@/hooks/use-stt-available';

let root: Root;
let state: ReturnType<typeof useSttAvailable>;
const fetchStatus = vi.fn<typeof fetch>();

function Probe() {
    state = useSttAvailable();
    return null;
}

beforeEach(() => {
    fetchStatus.mockReset();
    vi.stubGlobal('fetch', fetchStatus);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    root = createRoot(document.createElement('div'));
});

afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
});

it('reports STT availability from the status endpoint', async () => {
    fetchStatus.mockResolvedValue(Response.json({ sttAvailable: true }));
    await act(async () => root.render(createElement(Probe)));
    await act(async () => {
        await Promise.resolve();
    });
    expect(state).toEqual({ sttAvailable: true, checked: true });
});

it('marks STT unavailable when the status request fails', async () => {
    fetchStatus.mockResolvedValue(new Response('nope', { status: 503 }));
    await act(async () => root.render(createElement(Probe)));
    await act(async () => {
        await Promise.resolve();
    });
    expect(state).toEqual({ sttAvailable: false, checked: true });
});

it('marks STT unavailable when fetch throws', async () => {
    fetchStatus.mockRejectedValue(new Error('offline'));
    await act(async () => root.render(createElement(Probe)));
    await act(async () => {
        await Promise.resolve();
    });
    expect(state).toEqual({ sttAvailable: false, checked: true });
});