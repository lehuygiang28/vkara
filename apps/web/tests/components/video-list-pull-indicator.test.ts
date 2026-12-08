// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { VideoListPullHeader } from '@/components/pages/youtube/video-list-pull-indicator';

let root: Root;

const baseProps = {
    holdGap: 48,
    refreshThreshold: 56,
    maxPullGap: 96,
};

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    root = createRoot(document.body.appendChild(document.createElement('main')));
});

afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
});

function renderHeader(overrides: Partial<Parameters<typeof VideoListPullHeader>[0]> = {}) {
    act(() =>
        root.render(
            h(VideoListPullHeader, {
                pullPosition: 0,
                isRefreshing: false,
                ...baseProps,
                ...overrides,
            }),
        ),
    );
}

it('uses the held gap while refreshing and exposes busy state', () => {
    renderHeader({ isRefreshing: true });
    const host = document.querySelector('[aria-live="polite"]');
    expect(host?.getAttribute('aria-busy')).toBe('true');
    expect(host?.getAttribute('aria-label')).toBe('Refreshing');
    expect((host as HTMLElement).style.height).toBe('48px');
    expect(document.querySelector('.animate-spin')).not.toBeNull();
});

it('omits the spinner when the pull gap is too small', () => {
    renderHeader({ pullPosition: 4 });
    const host = document.querySelector('[aria-live="polite"]');
    expect((host as HTMLElement).style.height).toBe('4px');
    expect(document.querySelector('svg')).toBeNull();
});

it('scales and rotates the icon while the user is pulling', () => {
    renderHeader({ pullPosition: 40 });
    const host = document.querySelector('[aria-live="polite"]');
    expect(Number.parseInt((host as HTMLElement).style.height, 10)).toBeGreaterThan(16);
    const iconWrap = host?.querySelector('div[style*="transform"]') as HTMLElement | null;
    expect(iconWrap?.style.transform).toMatch(/rotate\(\d+deg\)/);
});

it('keeps the refresh icon upright when not actively dragging', () => {
    renderHeader({ pullPosition: 0, isRefreshing: true });
    const iconWrap = document.querySelector('[aria-live="polite"] div[style]') as HTMLElement;
    expect(iconWrap?.style.transform).toBe('');
});

it('dampens pull height after the refresh threshold', () => {
    renderHeader({ pullPosition: 80 });
    const dampened = document.querySelector('[aria-live="polite"]') as HTMLElement;
    const height = Number.parseInt(dampened.style.height, 10);
    expect(height).toBeLessThan(80);
    expect(height).toBeGreaterThanOrEqual(baseProps.refreshThreshold);
});