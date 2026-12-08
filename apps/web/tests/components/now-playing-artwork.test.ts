// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { isTikTokThumbnailVideo } from '@vkara/tiktok';

import { NowPlayingArtwork } from '@/components/pages/youtube/NowPlayingArtwork';

vi.mock('next/image', () => ({
    default: (props: { alt: string; className?: string }) =>
        h('img', { 'data-testid': 'tiktok-image', alt: props.alt, className: props.className }),
}));

vi.mock('@/components/youtube-thumbnail-image', () => ({
    YouTubeThumbnailImage: (props: { className?: string }) =>
        h('img', { 'data-testid': 'youtube-image', className: props.className }),
}));

vi.mock('@vkara/tiktok', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@vkara/tiktok')>();
    return {
        ...actual,
        isTikTokThumbnailVideo: vi.fn(actual.isTikTokThumbnailVideo),
    };
});

let root: Root;

const baseProps = {
    src: 'https://img.example/thumb.jpg',
    videoId: 'vid-1',
    title: 'Sample track',
};

beforeEach(() => {
    vi.mocked(isTikTokThumbnailVideo).mockReturnValue(false);
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    root = createRoot(document.body.appendChild(document.createElement('main')));
});

afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
});

function renderArtwork(overrides: Partial<Parameters<typeof NowPlayingArtwork>[0]> = {}) {
    act(() =>
        root.render(
            h(NowPlayingArtwork, {
                isPlaying: false,
                isLive: false,
                ...baseProps,
                ...overrides,
            }),
        ),
    );
}

it('shows the paused overlay and screen-reader hint for idle playback', () => {
    renderArtwork();
    expect(document.querySelector('[data-testid="youtube-image"]')?.className).toContain('opacity-50');
    expect(document.querySelector('.sr-only')?.textContent).toBe('Sample track, paused');
});

it('renders live equalizer chrome while playing a live stream', () => {
    renderArtwork({ isPlaying: true, isLive: true });
    expect(document.querySelector('.now-playing-eq-bar')?.className).toContain('bg-red-400');
    expect(document.querySelector('.sr-only')?.textContent).toBe('Sample track, live');
});

it('uses the TikTok image renderer when thumbnails are video assets', () => {
    vi.mocked(isTikTokThumbnailVideo).mockReturnValue(true);
    renderArtwork({ isPlaying: true, source: 'tiktok', videoUrl: 'https://tiktok.example/v/1' });
    expect(document.querySelector('[data-testid="tiktok-image"]')).not.toBeNull();
    expect(document.querySelector('.sr-only')?.textContent).toBe('Sample track, playing');
});