// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ScrollToTopListButton } from '@/components/scroll-to-top-list';

let root: Root;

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

it('renders nothing when hidden', () => {
    act(() => root.render(h(ScrollToTopListButton, { show: false, onClick: () => {}, label: 'Top' })));
    expect(document.querySelector('button')).toBeNull();
});

it('scrolls to the top when shown and clicked', () => {
    const onClick = vi.fn();
    act(() => root.render(h(ScrollToTopListButton, { show: true, onClick, label: 'Back to top' })));
    const button = document.querySelector('button');
    expect(button?.getAttribute('aria-label')).toBe('Back to top');
    act(() => button?.click());
    expect(onClick).toHaveBeenCalledOnce();
});