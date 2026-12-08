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

function iconWrapForPull(pullPosition: number): HTMLElement {
    renderHeader({ pullPosition });
    const host = document.querySelector('[aria-live="polite"]');
    const iconWrap = host?.querySelector('div[style*="width"]') as HTMLElement | null;
    if (!iconWrap) {
        throw new Error('expected pull icon wrapper');
    }
    return iconWrap;
}

function expectedPullRotationDeg(pullPosition: number): number {
    const progress = Math.min(1, pullPosition / baseProps.refreshThreshold);
    return Math.round(progress * 300);
}

function expectedIconSizePx(gap: number): number {
    const minIcon = 20;
    const maxIcon = 44;
    const minGapForIcon = 16;
    const padding = 4;
    if (gap < minGapForIcon) return 0;
    const maxFit = Math.max(0, gap - padding);
    const ratio = Math.min(1, gap / Math.max(baseProps.refreshThreshold, 1));
    const target = Math.round(minIcon + ratio * (maxIcon - minIcon));
    return Math.min(target, maxFit);
}

it('scales and rotates the pull icon proportionally while dragging', () => {
    const shallow = iconWrapForPull(20);
    expect(shallow.style.width).toBe(`${expectedIconSizePx(20)}px`);
    expect(shallow.style.height).toBe(`${expectedIconSizePx(20)}px`);
    expect(shallow.style.transform).toBe(`rotate(${expectedPullRotationDeg(20)}deg)`);

    renderHeader({ pullPosition: 40 });
    const host = document.querySelector('[aria-live="polite"]');
    const deep = host?.querySelector('div[style*="width"]') as HTMLElement;
    expect(deep.style.width).toBe(`${expectedIconSizePx(40)}px`);
    expect(deep.style.transform).toBe(`rotate(${expectedPullRotationDeg(40)}deg)`);
    expect(expectedPullRotationDeg(40)).toBeGreaterThan(expectedPullRotationDeg(20));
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