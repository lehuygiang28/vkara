import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';

const entry = new URL('../../apps/tizen/src/js/main.js', import.meta.url);

function boot(onLine: boolean, device = false) {
    vi.useFakeTimers();
    const elements = Object.fromEntries(['ua', 'splash', 'error', 'error-message'].map(id => {
        const classes = new Set<string>();
        return [id, { textContent: '', classList: { add: classes.add.bind(classes), remove: classes.delete.bind(classes), contains: classes.has.bind(classes) } }];
    }));
    const document = Object.assign(new EventTarget(), { getElementById: (id: string) => elements[id] });
    const window = Object.assign(new EventTarget(), { close: vi.fn(), location: { replace: vi.fn() } });
    const exit = vi.fn();
    const registerKey = vi.fn((key: string) => { if (key === 'MediaPlay') throw Error('unsupported'); });
    const setScreenSaver = vi.fn();
    const navigator = { onLine, userAgent: 'test-tv' };
    runInNewContext(readFileSync(entry, 'utf8'), {
        window, document, navigator, setTimeout, clearTimeout, Date,
        ...(device && { tizen: { application: { getCurrentApplication: () => ({ exit }) }, tvinputdevice: { registerKey } },
            webapis: { appcommon: { setScreenSaver, AppCommonScreenSaverState: { SCREEN_SAVER_OFF: 0 } } } }),
    }, { filename: entry.pathname });
    const press = (keyCode: number) => document.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode }));
    return { elements, window, press, navigator, exit, registerKey, setScreenSaver };
}

afterEach(() => vi.useRealTimers());

it('recovers from offline boot, shows a stalled handoff, then retries on OK', () => {
    const { window, elements, navigator, press } = boot(false);
    expect(elements['error-message'].textContent).toContain('No network connection');
    expect(window.location.replace).not.toHaveBeenCalled();
    navigator.onLine = true;
    window.dispatchEvent(new Event('online'));
    expect(window.location.replace).toHaveBeenCalledTimes(1);
    expect(elements.error.classList.contains('hidden')).toBe(true);
    expect(press(13)).toBe(true);
    vi.advanceTimersByTime(30_000);
    expect(elements.error.classList.contains('hidden')).toBe(false);
    expect(elements['error-message'].textContent).toContain('taking too long');
    expect(press(13)).toBe(false);
    expect(window.location.replace).toHaveBeenCalledTimes(2);
    expect(window.location.replace.mock.calls[1][0]).not.toBe(window.location.replace.mock.calls[0][0]);
    expect(press(10009)).toBe(false);
    expect(window.close).toHaveBeenCalledOnce();
});

it('configures the TV, tolerates an unsupported media key and exits natively on BACK', () => {
    const { window, elements, press, registerKey, setScreenSaver, exit } = boot(true, true);
    expect(elements.ua.textContent).toBe('test-tv');
    expect(setScreenSaver).toHaveBeenCalledWith(0);
    expect(registerKey).toHaveBeenCalledWith('MediaFastForward');
    expect(window.location.replace).toHaveBeenCalledOnce();
    expect(press(37)).toBe(true);
    expect(press(10009)).toBe(false);
    expect(exit).toHaveBeenCalledOnce();
    expect(window.close).not.toHaveBeenCalled();
});
