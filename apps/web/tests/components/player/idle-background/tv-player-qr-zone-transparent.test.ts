// @vitest-environment happy-dom
import { ok } from 'node:assert/strict';
import React, { act, createElement as h, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TvPlayerQrZone } from '@/components/pages/youtube/TvPlayerQrZone';

vi.mock('@/locales/client', () => ({ useScopedI18n: () => (key: string) => key }));
vi.mock('react-qrcode-logo', () => ({ QRCode: () => h('canvas') }));

const overlaySelector = '[class*="radial-gradient"]';
const baseProps = {
    roomId: '1234',
    locale: 'en',
    showQR: true,
    isIdle: true,
    onOpenSettingsAction: () => {},
} satisfies ComponentProps<typeof TvPlayerQrZone>;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});

function render(props: Partial<ComponentProps<typeof TvPlayerQrZone>> = {}) {
    act(() => root.render(h(TvPlayerQrZone, { ...baseProps, ...props })));
    const wrapper = container.firstElementChild;
    ok(wrapper, 'Expected the idle QR wrapper');
    return wrapper;
}

describe('TvPlayerQrZone idle background', () => {
    it('keeps the opaque background and decorative overlay by default', () => {
        const wrapper = render();

        expect(wrapper.classList.contains('bg-background')).toBe(true);
        expect(wrapper.classList.contains('tv-idle-qr-zone--over-video')).toBe(false);
        expect(wrapper.querySelector(overlaySelector)).not.toBeNull();
    });

    it('reveals the video without the decorative overlay and keeps the QR on a white card', () => {
        const wrapper = render({ transparentBackground: true });

        expect(wrapper.classList.contains('bg-transparent')).toBe(true);
        expect(wrapper.classList.contains('bg-background')).toBe(false);
        expect(wrapper.classList.contains('tv-idle-qr-zone--over-video')).toBe(true);
        expect(wrapper.querySelector(overlaySelector)).toBeNull();
        expect(wrapper.querySelector('.bg-white canvas')).not.toBeNull();
    });
});
