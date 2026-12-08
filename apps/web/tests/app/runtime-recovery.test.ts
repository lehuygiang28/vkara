// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import E2ERecoveryPage from '@/app/[locale]/e2e-recovery/page';
import GlobalError from '@/app/global-error';
import LocaleError from '@/app/[locale]/error';
import {
    AUTO_RESET_MS,
    ERROR_RECOVERY_STORAGE_KEY,
    HARD_RECOVER_MS,
} from '@/hooks/use-error-boundary-recovery';

const captureException = vi.hoisted(() => vi.fn());
const search = vi.hoisted(() => ({ query: '' }));
vi.mock('@sentry/nextjs', () => ({ captureException }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(search.query) }));

// Emulate Next's segment reset by remounting the page after a render failure.
class SegmentBoundary extends React.Component<
    { children?: React.ReactNode },
    { error: Error | null }
> {
    state = { error: null };
    static getDerivedStateFromError(error: Error) {
        return { error };
    }
    reset = () => this.setState({ error: null });
    render() {
        const { error } = this.state;
        return error ? h(LocaleError, { error, reset: this.reset }) : this.props.children;
    }
}

let root: Root | undefined;
let page: Document;

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubEnv('NODE_ENV', 'development');
    vi.useFakeTimers();
    captureException.mockClear();
    search.query = '';
    sessionStorage.clear();
    page = document.implementation.createHTMLDocument();
});

afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    sessionStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

async function render(element: React.ReactNode, container: Document | HTMLElement = page.body) {
    root = createRoot(container, { onCaughtError: () => {} });
    await act(async () => root?.render(element));
}

const advance = (ms: number) =>
    act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
    });
const status = () => page.querySelector('[role="status"]');

it('renders a standalone accessible crash document without leaking the diagnostic', () => {
    const html = renderToStaticMarkup(
        h(GlobalError, { error: new Error('internal crash details') }),
    );
    expect(html).toContain('<html lang="en"><head></head><body');
    expect(html).toContain('role="status" aria-live="polite" aria-busy="true"');
    expect(html).toContain('Reporting the issue');
    expect(html).not.toContain('internal crash details');
});

it('reports a root crash and invokes the supplied reset after the retry delay', async () => {
    const error = Object.assign(new Error('root crash'), { digest: 'root-digest' });
    const reset = vi.fn();
    await render(h(GlobalError, { error, reset }), page);
    expect(status()?.textContent).toBe('Recovering');
    expect(captureException).toHaveBeenCalledExactlyOnceWith(
        error,
        expect.objectContaining({
            tags: expect.objectContaining({
                recovery_fingerprint: 'root-digest',
                recovery_mode: 'soft',
            }),
        }),
    );
    await advance(AUTO_RESET_MS - 1);
    expect(reset).not.toHaveBeenCalled();
    await advance(1);
    expect(reset).toHaveBeenCalledTimes(1);
});

it('hard-navigates home and clears recovery state when no reset is available', async () => {
    const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
    await render(h(GlobalError, { error: new Error('root crash') }), page);
    expect(status()?.textContent).toBe('Taking you back');
    expect(sessionStorage.getItem(ERROR_RECOVERY_STORAGE_KEY)).not.toBeNull();
    await advance(HARD_RECOVER_MS - 1);
    expect(replace).not.toHaveBeenCalled();
    await advance(1);
    expect(replace).toHaveBeenCalledExactlyOnceWith('/');
    expect(sessionStorage.getItem(ERROR_RECOVERY_STORAGE_KEY)).toBeNull();
});

it('disables even hard-crash mode outside development', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    search.query = 'mode=hard';
    await render(h(E2ERecoveryPage));
    expect(page.body.textContent).toBe('Not available outside development.');
});

it('shows instructions when no crash mode is selected', async () => {
    await render(h(E2ERecoveryPage));
    expect(page.body.textContent).toContain('Use ?mode=soft or ?mode=hard');
});

it('recovers from a soft harness crash through the locale error page despite corrupt storage', async () => {
    search.query = 'mode=soft';
    sessionStorage.setItem(ERROR_RECOVERY_STORAGE_KEY, '{bad json');
    await render(h(SegmentBoundary, null, h(E2ERecoveryPage)));
    expect(status()?.getAttribute('data-recovery-phase')).toBe('retrying');
    expect(page.body.textContent).not.toContain('soft recovered');

    await advance(AUTO_RESET_MS);
    expect(page.body.textContent).toBe('soft recovered');
    expect(status()).toBeNull();
});

it('escalates a persistent harness crash to home after two failed resets', async () => {
    search.query = 'mode=hard';
    const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
    await render(h(SegmentBoundary, null, h(E2ERecoveryPage)));
    expect(status()?.getAttribute('data-recovery-phase')).toBe('retrying');

    await advance(AUTO_RESET_MS);
    expect(status()?.getAttribute('data-recovery-phase')).toBe('retrying');
    await advance(AUTO_RESET_MS);
    expect(status()?.getAttribute('data-recovery-phase')).toBe('redirecting');
    expect(replace).not.toHaveBeenCalled();

    await advance(HARD_RECOVER_MS);
    expect(replace).toHaveBeenCalledExactlyOnceWith('/');
});
