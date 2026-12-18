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
        expect(wrapper.classList.contains('opacity-100')).toBe(false);
        expect(wrapper.querySelector(overlaySelector)).toBeNull();
        expect(wrapper.querySelector('.bg-white canvas')).not.toBeNull();
    });

    it('fades and disables the entire transparent idle wrapper, then reveals it instantly', () => {
        const wrapper = render({ transparentBackground: true, overlayHidden: true });

        expect([...wrapper.classList]).toEqual(expect.arrayContaining([
            'opacity-0', 'transition-opacity', 'duration-700', 'pointer-events-none',
        ]));
        expect(wrapper.getAttribute('aria-hidden')).toBe('true');
        expect(wrapper.hasAttribute('inert')).toBe(true);
        expect(wrapper.querySelector('canvas')).not.toBeNull();

        const visible = render({ transparentBackground: true, overlayHidden: false });
        expect(visible.classList.contains('opacity-100')).toBe(true);
        for (const token of ['opacity-0', 'transition-opacity', 'duration-700', 'pointer-events-none']) {
            expect(visible.classList.contains(token)).toBe(false);
        }
        expect(visible.hasAttribute('aria-hidden')).toBe(false);
        expect(visible.hasAttribute('inert')).toBe(false);
    });

    it.each([true, false])('ignores overlayHidden on the opaque screen and corner QR (idle=%s)', (isIdle) => {
        const original = render({ isIdle, transparentBackground: !isIdle, disableLayoutMorph: true }).outerHTML;
        const updated = render({ isIdle, transparentBackground: !isIdle, disableLayoutMorph: true, overlayHidden: true });
        expect(updated.outerHTML).toBe(original);
    });

    it('preserves the default idle wrapper markup', () => {
        const wrapper = render({ disableLayoutMorph: true });
        expect(wrapper.className).toBe('absolute inset-0 z-[5] flex overflow-y-auto overscroll-y-contain px-4 py-safe-offset sm:px-8 bg-background items-start justify-center pt-4 sm:items-center sm:justify-center sm:py-8');
        expect(wrapper.getAttributeNames()).toEqual(['class']);
        expect(wrapper.querySelectorAll('button')).toHaveLength(1);
    });

    it('renders the labeled sound control inside the idle wrapper and delegates its click', () => {
        const onToggle = vi.fn();
        const soundToggle = { muted: true, onToggle };
        const wrapper = render({ transparentBackground: true, soundToggle });
        const button = wrapper.querySelector<HTMLButtonElement>('button[aria-label="Turn sound on"]');
        expect(button).not.toBeNull();
        ok(button);
        act(() => button.click());
        expect(onToggle).toHaveBeenCalledOnce();

        const hidden = render({ transparentBackground: true, overlayHidden: true, soundToggle });
        expect(hidden.querySelector('button[aria-label="Turn sound on"]')?.closest('[inert]')).toBe(hidden);
        const corner = render({ isIdle: false, soundToggle });
        expect(corner.querySelector('button[aria-label="Turn sound on"]')).toBeNull();
    });
});

describe('TvPlayerQrZone idle overlay focus restore', () => {
    const props = { transparentBackground: true };

    function qrButton() {
        const button = container.querySelector('button');
        ok(button, 'Expected the idle QR button');
        return button;
    }

    it('restores focus to the control that had it before the overlay went inert', () => {
        render({ ...props, overlayHidden: false });
        const button = qrButton();
        button.focus();
        expect(document.activeElement).toBe(button);

        render({ ...props, overlayHidden: true });
        // Simulate the browser blurring the focused child of an inert subtree.
        if (document.activeElement === button) button.blur();

        render({ ...props, overlayHidden: false });
        expect(document.activeElement).toBe(qrButton());
    });

    it('does not steal focus that moved elsewhere while the overlay was hidden', () => {
        render({ ...props, overlayHidden: false });
        qrButton().focus();
        render({ ...props, overlayHidden: true });
        const other = document.createElement('button');
        document.body.append(other);
        other.focus();

        render({ ...props, overlayHidden: false });
        expect(document.activeElement).toBe(other);
        other.remove();
    });

    it('does not focus anything on reveal when nothing inside the overlay was focused', () => {
        render({ ...props, overlayHidden: false });
        render({ ...props, overlayHidden: true });
        render({ ...props, overlayHidden: false });
        expect(document.activeElement).toBe(document.body);
    });
});
