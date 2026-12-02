import { describe, expect, it, vi } from 'vitest';

import { waitForSignal } from '../src/lib/wait-for-signal';

describe('waitForSignal', () => {
    it('resolves immediately when the signal is already true and does not subscribe', async () => {
        const subscribe = vi.fn();
        await expect(waitForSignal(subscribe, () => true, 1_000)).resolves.toBe(true);
        expect(subscribe).not.toHaveBeenCalled();
    });

    it('unsubscribes when the signal arrives', async () => {
        let listener: (() => void) | null = null;
        let unsubscribed = 0;
        let ready = false;
        const pending = waitForSignal(
            (next) => {
                listener = next;
                return () => {
                    unsubscribed += 1;
                    listener = null;
                };
            },
            () => ready,
            5_000,
        );

        ready = true;
        listener?.();

        await expect(pending).resolves.toBe(true);
        expect(unsubscribed).toBe(1);
    });

    it('unsubscribes on timeout so a later signal cannot linger', async () => {
        vi.useFakeTimers();
        let listener: (() => void) | null = null;
        let unsubscribed = 0;
        const pending = waitForSignal(
            (next) => {
                listener = next;
                return () => {
                    unsubscribed += 1;
                    listener = null;
                };
            },
            () => false,
            1_000,
        );

        await vi.advanceTimersByTimeAsync(1_000);
        await expect(pending).resolves.toBe(false);
        expect(unsubscribed).toBe(1);
        expect(listener).toBeNull();
        vi.useRealTimers();
    });
});
