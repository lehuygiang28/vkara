// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { CreatorCredit } from '@/components/creator-credit';
import { CREATOR_GITHUB_URL } from '@/lib/creator';

vi.mock('@/locales/client', () => ({
    useScopedI18n: () => (key: string) => key,
}));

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

it('renders a linked creator credit on phone layouts', () => {
    act(() => root.render(h(CreatorCredit)));
    const link = document.querySelector('a');
    expect(link?.getAttribute('href')).toBe(CREATOR_GITHUB_URL);
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(document.querySelector('footer')?.className).toContain('text-muted-foreground');
});

it('renders plain text and TV styling when links are disabled', () => {
    act(() => root.render(h(CreatorCredit, { linked: false, tone: 'tv', className: 'extra' })));
    expect(document.querySelector('a')).toBeNull();
    expect(document.querySelector('span')?.textContent).toContain('lehuygiang28');
    expect(document.querySelector('footer')?.className).toContain('tv-settings-credit');
    expect(document.querySelector('footer')?.className).toContain('extra');
});