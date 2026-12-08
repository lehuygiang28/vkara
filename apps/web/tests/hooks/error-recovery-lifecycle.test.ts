// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
    AUTO_RESET_MS,
    ERROR_RECOVERY_STORAGE_KEY,
    HARD_RECOVER_MS,
    fingerprintError,
    planRecoveryAttempt,
    useErrorBoundaryRecovery,
} from '@/hooks/use-error-boundary-recovery';

const captureException = vi.hoisted(() => vi.fn());
vi.mock('@sentry/nextjs', () => ({ captureException }));

const replace = vi.fn();
let root: Root;
let container: HTMLDivElement;

function RecoveryProbe({ error, reset }: { error: Error; reset?: () => void }) {
    return useErrorBoundaryRecovery(error, reset, { homeHref: '/en', boundaryTag: 'room' });
}

function render(error: Error, reset?: () => void) {
    act(() => root.render(createElement(RecoveryProbe, { error, reset })));
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, replace });
    replace.mockReset();
    captureException.mockReset();
    container = document.createElement('div');
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it('cancels stale reset timers and reports a recurring fingerprint only once before escalating', () => {
    const reset = vi.fn();
    const error = new Error('broken room');
    render(error, reset);
    expect(container.textContent).toBe('retrying');
    act(() => vi.advanceTimersByTime(AUTO_RESET_MS - 1));
    render(new Error(error.message), reset);
    act(() => vi.advanceTimersByTime(1));
    expect(reset).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(AUTO_RESET_MS - 1));
    expect(reset).toHaveBeenCalledTimes(1);
    render(new Error(error.message), reset);
    expect(container.textContent).toBe('redirecting');
    expect(captureException).toHaveBeenCalledExactlyOnceWith(error, {
        tags: {
            error_boundary: 'room',
            recovery_fingerprint: 'Error:broken room',
            recovery_attempt: '1',
            recovery_mode: 'soft',
        },
    });
    act(() => vi.advanceTimersByTime(HARD_RECOVER_MS));
    expect(replace).toHaveBeenCalledExactlyOnceWith('/en');
    expect(sessionStorage.getItem(ERROR_RECOVERY_STORAGE_KEY)).toBeNull();
});

it('records a thrown reset and navigates immediately rather than scheduling another attempt', () => {
    const failure = new Error('reset failed');
    render(new Error('failed render'), () => {
        throw failure;
    });
    act(() => vi.advanceTimersByTime(AUTO_RESET_MS));
    expect(captureException).toHaveBeenLastCalledWith(failure, {
        tags: { error_boundary: 'reset_failed' },
    });
    expect(replace).toHaveBeenCalledExactlyOnceWith('/en');
    expect(sessionStorage.getItem(ERROR_RECOVERY_STORAGE_KEY)).toBeNull();
});

it('schedules hard recovery without a reset callback, but cancels it if the boundary changes', () => {
    render(new Error('no reset available'));
    expect(container.textContent).toBe('redirecting');
    const reset = vi.fn();
    render(new Error('different boundary'), reset);
    act(() => vi.advanceTimersByTime(HARD_RECOVER_MS));
    expect(reset).toHaveBeenCalledOnce();
    expect(replace).not.toHaveBeenCalled();
});

it.each([
    'not JSON',
    'null',
    '5',
    '{}',
    '{"fingerprint":"Error:recover"}',
    '{"fingerprint":"Error:recover","attempts":5}',
    '{"fingerprint":"Error:recover","attempts":5,"lastAt":0}',
])('starts a fresh recovery attempt after invalid or stale session data (%s)', (stored) => {
    vi.setSystemTime(5 * 60 * 1000 + 1);
    sessionStorage.setItem(ERROR_RECOVERY_STORAGE_KEY, stored);
    expect(planRecoveryAttempt(new Error('recover'))).toEqual({
        fingerprint: 'Error:recover',
        attempts: 1,
        mode: 'soft',
    });
});

it('groups errors without a usable name or digest by their remaining error details', () => {
    expect(fingerprintError({ digest: '', name: '', message: '' })).toBe('Error:');
    expect(fingerprintError({})).toBe('Error:[object Object]');
    expect(fingerprintError('x'.repeat(200))).toBe(`unknown:${'x'.repeat(152)}`);
});
