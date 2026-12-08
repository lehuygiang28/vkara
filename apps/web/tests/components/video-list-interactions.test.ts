// @vitest-environment happy-dom
import type { YouTubeVideo } from '@vkara/youtube';
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { VideoList } from '@/components/pages/youtube/VideoList';
import { VideoChannels } from '@/components/video-channels';

vi.mock('@/locales/client', () => ({
    useI18n: () => String,
    useScopedI18n: () => (key: string, params?: { count: number }) =>
        params ? `${key}: ${params.count}` : key,
}));
vi.mock('next/image', () => ({ default: ({ alt }: { alt: string }) => h('img', { alt }) }));

const song: YouTubeVideo = {
    id: 'abcdefghijk',
    url: 'https://www.youtube.com/watch?v=abcdefghijk',
    title: 'First song',
    type: 'video',
    duration: 60,
    duration_formatted: '1:00',
    uploadedAt: '',
    views: 0,
    thumbnails: [],
    channels: [],
};
const next = { ...song, id: 'lmnopqrstuv', title: 'Second song' };
let root: Root;
let container: HTMLElement;

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(640);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(360);
    container = document.body.appendChild(document.createElement('main'));
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

function find(selector: string, name: string) {
    const element = [...container.querySelectorAll<HTMLElement>(selector)].find((el) =>
        el.textContent?.includes(name),
    );
    if (!element) throw new Error(`Missing ${selector} named ${name}`);
    return element;
}

function press(target: HTMLElement, key: string) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    act(() => {
        target.focus();
        target.dispatchEvent(event);
    });
    return event.defaultPrevented;
}

it('toggles one row at a time by keyboard and does not leak row-action events', () => {
    const queue = vi.fn();
    const outerClick = vi.fn();
    const outerKey = vi.fn();
    act(() =>
        root.render(
            h(
                'section',
                { onClick: outerClick, onKeyDown: outerKey },
                h(VideoList, {
                    videos: [song, next],
                    renderActions: (video, { closeMenu }) =>
                        h(
                            'button',
                            {
                                onClick: () => {
                                    queue(video.id);
                                    closeMenu();
                                },
                            },
                            `Queue ${video.title}`,
                        ),
                }),
            ),
        ),
    );

    const first = find('[role=button]', song.title);
    const second = find('[role=button]', next.title);
    expect(press(first, 'ArrowDown')).toBe(false);
    expect(container.querySelector('button')).toBeNull();
    expect(press(first, ' ')).toBe(true);
    expect(find('button', `Queue ${song.title}`)).toBeDefined();
    expect(press(first, 'Enter')).toBe(true);
    expect(container.querySelector('button')).toBeNull();
    act(() => first.click());
    press(second, 'Enter');
    const action = find('button', `Queue ${next.title}`);
    expect(container.querySelectorAll('button')).toHaveLength(1);

    outerClick.mockClear();
    outerKey.mockClear();
    press(action, 'Enter');
    act(() => action.click());
    expect(queue).toHaveBeenCalledExactlyOnceWith(next.id);
    expect(outerClick).not.toHaveBeenCalled();
    expect(outerKey).not.toHaveBeenCalled();
    expect(container.querySelector('button')).toBeNull();
});

it('deduplicates pagination while loading and retries an error even when hasMore is false', () => {
    let intersect: ((isIntersecting: boolean) => void) | undefined;
    const disconnect = vi.fn();
    class Observer extends IntersectionObserver {
        constructor(
            private callback: IntersectionObserverCallback,
            options?: IntersectionObserverInit,
        ) {
            super(callback, options);
        }
        observe(target: Element) {
            intersect = (isIntersecting) => {
                const rect = target.getBoundingClientRect();
                const entry = {
                    isIntersecting,
                    target,
                    time: 0,
                    rootBounds: null,
                    intersectionRatio: isIntersecting ? 1 : 0,
                    boundingClientRect: rect,
                    intersectionRect: rect,
                };
                this.callback([entry], this);
            };
        }
        disconnect() {
            intersect = undefined;
            disconnect();
        }
    }
    vi.stubGlobal('IntersectionObserver', Observer);
    const load = vi.fn();
    const render = (hasMore: boolean, isLoading: boolean, loadError?: string) =>
        act(() =>
            root.render(
                h(VideoList, {
                    videos: [song],
                    renderActions: () => null,
                    onLoadMore: load,
                    hasMore,
                    isLoading,
                    loadError,
                }),
            ),
        );

    render(true, false);
    expect(intersect).toBeDefined();
    act(() => intersect?.(false));
    expect(load).not.toHaveBeenCalled();
    act(() => {
        intersect?.(true);
        intersect?.(true);
    });
    expect(load).toHaveBeenCalledOnce();
    render(true, true);
    expect(disconnect).toHaveBeenCalledOnce();
    expect(intersect).toBeUndefined();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();

    render(false, false, 'Page failed');
    expect(container.querySelector('[role=status]')?.textContent).toContain('Page failed');
    act(() => {
        intersect?.(true);
        intersect?.(true);
    });
    expect(load).toHaveBeenCalledTimes(2);
    render(false, false);
    expect(intersect).toBeUndefined();
    expect(container.querySelector('[role=status]')).toBeNull();
});

it('keeps verification on the credited channel and accounts for hidden collaborators', () => {
    const video = {
        channels: [
            { name: 'Lead', verified: true },
            { name: 'Second', verified: false },
            { name: 'Third', verified: false },
        ],
    };
    act(() => root.render(h(VideoChannels, { video, density: 'compact' })));
    expect(container.textContent).toBe('LeadmoreChannels: 2');
    expect(
        container.querySelector('[aria-label="Verified channel"]')?.parentElement?.textContent,
    ).toBe('Lead');

    act(() => root.render(h(VideoChannels, { video, allowNameWrap: true, align: 'center' })));
    expect(container.textContent).toBe('Lead,SecondandThird');
    expect(container.querySelectorAll('[aria-label="Verified channel"]')).toHaveLength(1);
    act(() =>
        root.render(
            h(VideoChannels, {
                video: { channels: [], channel: { name: 'Legacy' } },
                allowNameWrap: true,
            }),
        ),
    );
    expect(container.textContent).toBe('Legacy');
    expect(container.querySelector('[aria-label="Verified channel"]')).toBeNull();
});

it('pulls to refresh only with results and announces refresh until the request settles', async () => {
    const pending = Promise.withResolvers<void>();
    const refresh = vi.fn(() => pending.promise);
    const render = (videos: YouTubeVideo[], isLoading = false) =>
        act(() =>
            root.render(
                h(VideoList, { videos, isLoading, renderActions: () => null, onRefresh: refresh }),
            ),
        );
    const refreshing = () => container.querySelector('[aria-label="Refreshing"][aria-busy="true"]');
    function pull(to: number) {
        const surface = container.querySelector('[aria-live="polite"]');
        if (!surface) throw new Error('Missing refresh surface');
        for (const [type, clientY] of [
            ['touchstart', 20],
            ['touchmove', to],
            ['touchend', 0],
        ] as const) {
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.defineProperty(event, 'targetTouches', {
                value: type === 'touchend' ? [] : [{ clientY }],
            });
            act(() => surface.dispatchEvent(event));
        }
    }

    render([]);
    pull(600);
    render([song], true);
    pull(600);
    render([song]);
    pull(60);
    expect(refresh).not.toHaveBeenCalled();

    pull(600);
    expect(refresh).toHaveBeenCalledOnce();
    expect(refreshing()).not.toBeNull();
    pull(600);
    expect(refresh).toHaveBeenCalledOnce();
    await act(async () => pending.resolve());
    expect(refreshing()).toBeNull();
});
