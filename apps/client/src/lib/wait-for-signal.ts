/** Wait until `ready` is true. The listener is always removed, including when the wait times out. */
export function waitForSignal(
    subscribe: (listener: () => void) => () => void,
    ready: () => boolean,
    timeoutMs: number,
): Promise<boolean> {
    if (ready()) return Promise.resolve(true);

    return new Promise((resolve) => {
        let settled = false;
        const finish = (ok: boolean) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            unsubscribe();
            resolve(ok);
        };
        const unsubscribe = subscribe(() => {
            if (ready()) finish(true);
        });
        const timer = setTimeout(() => finish(false), timeoutMs);
    });
}
