// @vitest-environment happy-dom
import { ok } from 'node:assert/strict';
import React, { act, createElement as h, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    IDLE_SOUND_FOCUS_KEY,
    IdleSoundToggle,
} from '@/components/player/idle-background/idle-sound-toggle';

const spatial = vi.hoisted(() => ({ register: vi.fn() }));
vi.mock('@noriginmedia/norigin-spatial-navigation-react', () => ({
    useFocusable: (config: { focusKey?: string }) => {
        spatial.register(config);
        return { ref: { current: null }, focused: true, focusKey: config.focusKey };
    },
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    spatial.register.mockClear();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});

function render(props: ComponentProps<typeof IdleSoundToggle>) {
    act(() => root.render(h(IdleSoundToggle, props)));
    return container.querySelector('button');
}

describe('IdleSoundToggle', () => {
    const labels = [
        ['en', true, 'Turn sound on'],
        ['en', false, 'Turn sound off'],
        ['vi', true, 'Bật âm thanh'],
        ['vi', false, 'Tắt âm thanh'],
    ] as const;

    it.each(labels)('renders the %s label when muted=%s and toggles on click', (locale, muted, label) => {
        const onToggle = vi.fn();
        const button = render({ locale, muted, onToggle });

        expect(button).not.toBeNull();
        ok(button);
        expect(button.type).toBe('button');
        expect(button.tabIndex).toBe(0);
        expect(button.getAttribute('aria-label')).toBe(label);
        expect(button.getAttribute('aria-pressed')).toBe(String(!muted));
        expect(spatial.register).not.toHaveBeenCalled();
        act(() => button.click());
        expect(onToggle).toHaveBeenCalledOnce();
    });

    it('registers the labeled TV focus leaf and toggles on remote Enter', () => {
        const onToggle = vi.fn();
        expect(IDLE_SOUND_FOCUS_KEY).toBe('TV_IDLE_SOUND_TOGGLE');
        const button = render({ locale: 'en', muted: true, onToggle, focusKey: IDLE_SOUND_FOCUS_KEY });

        expect(button?.parentElement?.getAttribute('data-focused')).toBe('true');
        expect(button?.tabIndex).toBe(-1);
        expect(spatial.register).toHaveBeenCalledWith(expect.objectContaining({
            focusKey: IDLE_SOUND_FOCUS_KEY,
            accessibilityLabel: 'Turn sound on',
            onEnterPress: onToggle,
        }));
        const remoteEnter = spatial.register.mock.lastCall?.[0]?.onEnterPress;
        expect(remoteEnter).toEqual(expect.any(Function));
        act(() => remoteEnter());
        expect(onToggle).toHaveBeenCalledOnce();
    });
});
