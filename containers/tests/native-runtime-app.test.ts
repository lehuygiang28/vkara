import * as React from '../../apps/web/node_modules/react';
import { createRoot } from '../../apps/web/node_modules/react-dom/client';
import { Window } from '../../apps/web/node_modules/happy-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../../apps/android-tv/App';

type Navigation = { url: string; canGoBack: boolean; loading: boolean };
type NativeWebView = {
    source: { uri: string };
    onNavigationStateChange: (navigation: Navigation) => void;
    onShouldStartLoadWithRequest: (request: { url: string }) => boolean;
    onError: () => void;
    onHttpError: () => void;
};

const native = vi.hoisted(() => ({
    config: { extra: undefined as { vkaraTvUrl?: string } | undefined },
    network: vi.fn<() => Promise<{ isConnected: boolean }>>(),
    activateKeepAwake: vi.fn(),
    deactivateKeepAwake: vi.fn(),
    exitApp: vi.fn(),
    back: new Set<() => boolean>(),
    web: null as NativeWebView | null,
    goBack: vi.fn(),
    stopLoading: vi.fn(),
    clearHistory: vi.fn(),
    registerRootComponent: vi.fn(),
}));

vi.mock('../../apps/android-tv/node_modules/expo', () => ({
    registerRootComponent: native.registerRootComponent,
}));
vi.mock('../../apps/android-tv/node_modules/react', () => React);
vi.mock('../../apps/android-tv/node_modules/expo-constants', () => ({
    default: { expoConfig: native.config },
}));
vi.mock('../../apps/android-tv/node_modules/expo-network', () => ({
    getNetworkStateAsync: native.network,
}));
vi.mock('../../apps/android-tv/node_modules/expo-keep-awake', () => ({
    activateKeepAwakeAsync: native.activateKeepAwake,
    deactivateKeepAwake: native.deactivateKeepAwake,
}));
vi.mock('../../apps/android-tv/node_modules/expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('../../apps/android-tv/node_modules/react-native', () => ({
    View: ({ children }: { children: React.ReactNode }) => React.createElement('div', {}, children),
    Text: ({ children }: { children: React.ReactNode }) =>
        React.createElement('span', {}, children),
    ActivityIndicator: () => React.createElement('div', { role: 'progressbar' }),
    Pressable: ({ children, onPress }: { children: React.ReactNode; onPress: () => void }) =>
        React.createElement('button', { onClick: onPress }, children),
    StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
    BackHandler: {
        addEventListener(event: string, callback: () => boolean) {
            expect(event).toBe('hardwareBackPress');
            native.back.add(callback);
            return { remove: () => native.back.delete(callback) };
        },
        exitApp: native.exitApp,
    },
}));
vi.mock('../../apps/android-tv/node_modules/react-native-webview', () => ({
    WebView: React.forwardRef<unknown, NativeWebView>(function WebView(props, ref) {
        React.useImperativeHandle(ref, () => ({
            goBack: native.goBack,
            stopLoading: native.stopLoading,
            clearHistory: native.clearHistory,
        }));
        React.useLayoutEffect(() => {
            native.web = props;
            return () => {
                native.web = null;
            };
        }, [props]);
        return React.createElement('div', { 'data-url': props.source.uri });
    }),
}));

const tvUrl = 'https://tv.invalid/room';
const now = 1_800_000_000_000;
let window: Window;
let host: ReturnType<Window['document']['createElement']>;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
    vi.clearAllMocks();
    native.config.extra = { vkaraTvUrl: tvUrl };
    native.network.mockReset().mockResolvedValue({ isConnected: true });
    window = new Window();
    host = window.document.createElement('div');
    window.document.body.appendChild(host);
    vi.stubGlobal('window', window);
    vi.stubGlobal('document', window.document);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('React', React);
    vi.useFakeTimers();
    vi.setSystemTime(now);
    root = createRoot(host as unknown as Parameters<typeof createRoot>[0]);
});

afterEach(async () => {
    await React.act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
});

function webView() {
    if (!native.web) throw new Error('Expected the Android WebView to be mounted');
    return native.web;
}

function pressBack() {
    expect(native.back.size).toBe(1);
    for (const handler of native.back) expect(handler()).toBe(true);
}

function retry() {
    const button = host.querySelector('button');
    expect(button?.textContent).toMatch(/Retry/);
    if (!button) throw new Error('Expected retry button');
    return React.act(async () => button.click());
}

async function render() {
    await React.act(async () => root.render(React.createElement(App)));
}

function advance(ms: number) {
    return React.act(async () => {
        vi.advanceTimersByTime(ms);
    });
}

it('registers the TV shell as the Expo root component', async () => {
    await import('../../apps/android-tv/index.js');
    expect(native.registerRootComponent).toHaveBeenCalledExactlyOnceWith(App);
});

it('bakes the launch timestamp ahead of the fragment and restricts navigation to its own HTTP(S) origin', async () => {
    native.config.extra = { vkaraTvUrl: `  ${tvUrl}?mode=tv#song  ` };
    await render();
    const web = webView();
    expect(web.source.uri).toBe(`${tvUrl}?mode=tv&launch=${now}#song`);
    for (const [url, allowed] of [
        ['https://tv.invalid/playlist', true],
        ['http://tv.invalid/playlist', false],
        ['https://tv.invalid:8443/playlist', false],
        ['https://elsewhere.invalid/', false],
        ['blob:https://tv.invalid/id', false],
        ['not a URL', false],
    ] as const) {
        expect(web.onShouldStartLoadWithRequest({ url }), url).toBe(allowed);
    }
});

it('keeps loading until a real page commits, then clears stale history and hands BACK to the WebView', async () => {
    await render();
    expect(native.activateKeepAwake).toHaveBeenCalledWith('vkara-tv-shell');
    for (const event of [
        { url: tvUrl, loading: true },
        { url: '', loading: false },
        { url: 'about:blank', loading: false },
    ]) {
        await React.act(() => webView().onNavigationStateChange({ ...event, canGoBack: true }));
        expect(host.querySelector('[role=progressbar]')).not.toBeNull();
        expect(native.clearHistory).not.toHaveBeenCalled();
    }
    pressBack();
    expect(native.exitApp).toHaveBeenCalledTimes(1);
    expect(native.goBack).not.toHaveBeenCalled();

    await React.act(() =>
        webView().onNavigationStateChange({ url: tvUrl, loading: false, canGoBack: false }),
    );
    expect(host.querySelector('[role=progressbar]')).toBeNull();
    expect(native.clearHistory).toHaveBeenCalledTimes(1);
    pressBack();
    expect(native.exitApp).toHaveBeenCalledTimes(2);

    await React.act(() =>
        webView().onNavigationStateChange({
            url: `${tvUrl}/song`,
            loading: false,
            canGoBack: true,
        }),
    );
    pressBack();
    expect(native.goBack).toHaveBeenCalledTimes(1);
    expect(native.exitApp).toHaveBeenCalledTimes(2);
    expect(native.clearHistory).toHaveBeenCalledTimes(1);
    await advance(30_000);
    expect(webView().source.uri).toBe(`${tvUrl}?launch=${now}`);
    expect(host.querySelector('button')).toBeNull();
});

it('shows an offline error and can retry even when the network API is unavailable', async () => {
    native.network.mockResolvedValueOnce({ isConnected: false });
    await render();
    expect(host.textContent).toContain('No network connection');
    expect(native.web).toBeNull();
    pressBack();
    expect(native.exitApp).toHaveBeenCalledTimes(1);

    native.network.mockRejectedValueOnce(new Error('Network API unavailable'));
    await retry();
    expect(host.textContent).not.toContain('No network connection');
    expect(webView().source.uri).toBe(`${tvUrl}?launch=${now}`);
    expect(host.querySelector('[role=progressbar]')).not.toBeNull();
});

it('stops an uncommitted load at the deadline and gives retries a fresh timestamp and deadline', async () => {
    await render();
    await advance(29_999);
    expect(webView().source.uri).toBe(`${tvUrl}?launch=${now}`);
    await advance(1);
    expect(host.textContent).toContain('taking too long to load');
    expect(native.stopLoading).toHaveBeenCalledTimes(1);
    expect(native.web).toBeNull();

    await retry();
    expect(webView().source.uri).toBe(`${tvUrl}?launch=${now + 30_000}`);
    await advance(29_999);
    expect(host.querySelector('button')).toBeNull();
    await React.act(() => root.unmount());
    expect(native.back.size).toBe(0);
    expect(native.deactivateKeepAwake).toHaveBeenCalledExactlyOnceWith('vkara-tv-shell');
    await advance(1);
    expect(native.stopLoading).toHaveBeenCalledTimes(1);
});

it.each(['onError', 'onHttpError'] as const)(
    'recovers from the WebView %s event',
    async (event) => {
        await render();
        await React.act(() => webView()[event]());
        expect(native.stopLoading).toHaveBeenCalledTimes(1);
        expect(native.web).toBeNull();
        expect(host.textContent).toContain('Failed to load vkara');
        await advance(30_000);
        expect(host.textContent).toContain('Failed to load vkara');
        await retry();
        expect(webView().source.uri).toBe(`${tvUrl}?launch=${now + 30_000}`);
    },
);

it('refuses to mount a WebView without a baked handoff URL', async () => {
    native.config.extra = undefined;
    await expect(render()).rejects.toThrow('Missing baked vkaraTvUrl');
    expect(native.web).toBeNull();
    expect(native.network).not.toHaveBeenCalled();
});

it.each(['connected', 'unavailable'])(
    'does not reopen the WebView if a queued native error interrupts a retry (%s)',
    async (network) => {
        await render();
        const reportNativeError = webView().onError;
        await React.act(() => reportNativeError());

        const pending = Promise.withResolvers<{ isConnected: boolean }>();
        native.network.mockReturnValueOnce(pending.promise);
        await retry();
        expect(host.querySelector('[role=progressbar]')).not.toBeNull();
        await React.act(() => reportNativeError());

        await React.act(async () => {
            if (network === 'connected') pending.resolve({ isConnected: true });
            else pending.reject(new Error('Network API unavailable'));
        });
        expect(host.textContent).toContain('Failed to load vkara');
        expect(native.web).toBeNull();
        await advance(30_000);
        expect(host.textContent).toContain('Failed to load vkara');
    },
);
