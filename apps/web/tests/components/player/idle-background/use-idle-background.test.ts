// @vitest-environment happy-dom
import { ok } from 'node:assert/strict';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useIdleBackground } from '@/components/player/idle-background/use-idle-background';

const envKey = 'NEXT_PUBLIC_VKARA_IDLE_PLAYLIST_URL';
const playlistUrl = 'https://www.youtube.com/playlist?list=PL_idle-123456789';
const nextPlaylistUrl = 'https://www.youtube.com/playlist?list=PL_next-123456789';

function Host({ idle }: { idle: boolean }) {
    const background = useIdleBackground(idle);
    return h('button', {
        'aria-pressed': background.active,
        value: background.playlistUrl,
        onClick: background.onFailure,
    });
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubEnv(envKey, undefined);
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

function render(idle: boolean) {
    act(() => root.render(h(Host, { idle })));
    const button = container.querySelector('button');
    ok(button, 'Expected the test host to render');
    return button;
}

describe('useIdleBackground', () => {
    it('is inactive when the host is not idle despite a valid playlist', () => {
        vi.stubEnv(envKey, playlistUrl);

        expect(render(false).getAttribute('aria-pressed')).toBe('false');
    });

    it.each([undefined, 'not a playlist URL'])('is inactive while idle with URL %j', (url) => {
        vi.stubEnv(envKey, url);

        expect(render(true).getAttribute('aria-pressed')).toBe('false');
    });

    it('activates a valid playlist while idle and exposes its URL', () => {
        vi.stubEnv(envKey, playlistUrl);

        const button = render(true);

        expect(button.getAttribute('aria-pressed')).toBe('true');
        expect(button.value).toBe(playlistUrl);
    });

    it('deactivates on failure and stays inactive through another idle period', () => {
        vi.stubEnv(envKey, playlistUrl);

        const button = render(true);
        const beforeFailure = button.getAttribute('aria-pressed');
        act(() => button.click());
        const afterFailure = button.getAttribute('aria-pressed');
        render(false);
        const nextIdle = render(true).getAttribute('aria-pressed');

        expect({ beforeFailure, afterFailure, nextIdle }).toEqual({
            beforeFailure: 'true',
            afterFailure: 'false',
            nextIdle: 'false',
        });
    });

    it('activates a different playlist after the previous playlist fails', () => {
        vi.stubEnv(envKey, playlistUrl);
        const button = render(true);
        act(() => button.click());
        expect(button.getAttribute('aria-pressed')).toBe('false');

        vi.stubEnv(envKey, nextPlaylistUrl);
        const updated = render(true);

        expect(updated.getAttribute('aria-pressed')).toBe('true');
        expect(updated.value).toBe(nextPlaylistUrl);
    });
});
