// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { QRScanner } from '@/components/qr-scanner';

const translate = (key: string) => key;
const start = vi.fn(), destroy = vi.fn(), toast = vi.fn(), onScan = vi.fn();
let decode: (value: string) => void;
vi.mock('@/locales/client', () => ({ useScopedI18n: () => translate }));
vi.mock('@/hooks/use-toast', () => ({ toast: (value: unknown) => toast(value) }));
vi.mock('@/lib/qr-scanner-setup', () => ({ createQrScanner: (_video: HTMLVideoElement, callback: typeof decode) => { decode = callback; return { start, destroy }; } }));

let root: Root;
beforeEach(() => {
    vi.stubGlobal('React', React); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks(); start.mockResolvedValue(undefined);
    root = createRoot(document.body.appendChild(document.createElement('main')));
    act(() => root.render(h(QRScanner, { onScan })));
});
afterEach(() => { act(() => root.unmount()); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function click(label: string) {
    const button = [...document.querySelectorAll('button')].find(el => el.textContent === label);
    if (!button) throw new Error(`Missing button: ${label}`);
    await act(async () => { button.click(); await vi.dynamicImportSettled(); });
}
it.each([
    [new DOMException('Denied', 'NotAllowedError'), 'permissionDenied'],
    [new Error('No camera'), 'genericError'],
])('recovers from camera failure (%s) and delivers only the first scan', async (error, description) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    start.mockRejectedValueOnce(error);
    await click('buttonText');
    await act(async () => { await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description }))); });
    expect(document.querySelector('[role=dialog]')?.textContent).toContain(description);
    await click('retry');
    await act(async () => { await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2)); });
    act(() => { decode('room-link'); decode('duplicate'); });
    expect(onScan.mock.calls).toEqual([['room-link']]); expect(document.querySelector('[role=dialog]')).toBeNull(); expect(destroy).toHaveBeenCalledTimes(2);
});
it('stops the camera without delivering a scan', async () => {
    await click('buttonText'); await act(async () => { await vi.waitFor(() => expect(start).toHaveBeenCalledOnce()); });
    await click('stopScanning'); expect(destroy).toHaveBeenCalledOnce(); expect(onScan).not.toHaveBeenCalled();
});
