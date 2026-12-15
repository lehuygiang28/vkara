// @vitest-environment happy-dom
import { ok } from 'node:assert/strict';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useIdleBackground, type IdleSource } from '@/components/player/idle-background';
import { loadIdleSource } from '@/components/player/idle-background/idle-source-client';

vi.mock('@/components/player/idle-background/idle-source-client', () => ({
    loadIdleSource: vi.fn(),
}));

const loadSource = vi.mocked(loadIdleSource);
const playlist = { type: 'playlist', listId: 'PLRifuE5ieefo' } satisfies IdleSource;
const videos = { type: 'videos', videoIds: ['dQw4w9WgXcQ'] } satisfies IdleSource;

function Host({ idle }: { idle: boolean }) {
    const background = useIdleBackground(idle);
    return h('button', {
        'aria-pressed': background.active,
        value: JSON.stringify(background.source),
        onClick: background.onFailure,
    });
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    loadSource.mockReset().mockResolvedValue(null);
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});

async function render(idle: boolean, key = 'host') {
    await act(async () => root.render(h(Host, { idle, key })));
    const button = container.querySelector('button');
    ok(button, 'Expected the test host to render');
    return button;
}

describe('useIdleBackground', () => {
    it('does not load config until the host becomes idle', async () => {
        loadSource.mockResolvedValue(playlist);

        const button = await render(false);
        expect(button.getAttribute('aria-pressed')).toBe('false');
        expect(loadSource).not.toHaveBeenCalled();

        await render(true);
        expect(loadSource).toHaveBeenCalledOnce();
    });

    it('is inactive while idle when no source is configured', async () => {
        const button = await render(true);

        expect(button.getAttribute('aria-pressed')).toBe('false');
        expect(button.value).toBe('null');
        expect(loadSource).toHaveBeenCalledOnce();
    });

    it('activates only after a valid source has loaded and exposes the descriptor', async () => {
        const pending = Promise.withResolvers<IdleSource>();
        loadSource.mockReturnValue(pending.promise);

        const button = await render(true);
        expect(button.getAttribute('aria-pressed')).toBe('false');
        await act(async () => pending.resolve(playlist));

        expect(button.getAttribute('aria-pressed')).toBe('true');
        expect(button.value).toBe(JSON.stringify(playlist));
    });

    it('deactivates on failure and stays inactive through another idle period', async () => {
        loadSource.mockResolvedValue(playlist);

        const button = await render(true);
        const beforeFailure = button.getAttribute('aria-pressed');
        act(() => button.click());
        const afterFailure = button.getAttribute('aria-pressed');
        await render(false);
        const nextIdle = (await render(true)).getAttribute('aria-pressed');

        expect({ beforeFailure, afterFailure, nextIdle }).toEqual({
            beforeFailure: 'true',
            afterFailure: 'false',
            nextIdle: 'false',
        });
        expect(loadSource).toHaveBeenCalledOnce();
    });

    it('activates a different source when a new host loads it after the previous host fails', async () => {
        loadSource.mockResolvedValueOnce(playlist).mockResolvedValueOnce(videos);
        const button = await render(true);
        expect(button.getAttribute('aria-pressed')).toBe('true');
        act(() => button.click());
        expect(button.getAttribute('aria-pressed')).toBe('false');

        const updated = await render(true, 'new-host');

        expect(updated.getAttribute('aria-pressed')).toBe('true');
        expect(updated.value).toBe(JSON.stringify(videos));
    });
});
