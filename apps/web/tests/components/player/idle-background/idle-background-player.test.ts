// @vitest-environment happy-dom
import { ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { IdleBackgroundPlayer, type IdleSource } from '@/components/player/idle-background';
import type { IdlePlayerLike } from '@/components/player/idle-background/idle-playlist-controller';

type YouTubeProps = {
    opts?: unknown;
    videoId?: string;
    onReady?: (event: { target: IdlePlayerLike }) => void;
    onError?: (event: { target: IdlePlayerLike; data: number }) => void;
};

const youtube = vi.hoisted((): { props?: YouTubeProps } => ({}));

vi.mock('react-youtube', () => ({
    default: (props: YouTubeProps) => {
        youtube.props = props;
        return h('div', { 'data-fake-youtube': '' });
    },
}));

const listId = 'PL_idle-123456789';
const playlist = { type: 'playlist', listId } satisfies IdleSource;
const firstId = 'dQw4w9WgXcQ';
const secondId = 'abc_DEF-123';
const thirdId = '123456789ab';

let container: HTMLDivElement;
let root: Root | undefined;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    youtube.props = undefined;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    unmount();
    container.remove();
    vi.unstubAllGlobals();
});

function render(props: Parameters<typeof IdleBackgroundPlayer>[0]) {
    act(() => root?.render(h(IdleBackgroundPlayer, props)));
}

function unmount() {
    act(() => root?.unmount());
    root = undefined;
}

function makePlayer() {
    return {
        mute: vi.fn(),
        stopVideo: vi.fn(),
        playVideoAt: vi.fn(),
        nextVideo: vi.fn(),
        getPlaylist: vi.fn(() => ['a', 'b']),
        getPlaylistIndex: vi.fn(() => 0),
    } satisfies IdlePlayerLike;
}

describe('IdleBackgroundPlayer', () => {
    const invalidSources: { source: IdleSource | null | undefined }[] = [
        { source: null },
        { source: undefined },
        { source: { type: 'playlist', listId: 'short' } },
        { source: { type: 'videos', videoIds: ['bad'] } },
    ];

    it.each(invalidSources)('renders nothing for $source', ({ source }) => {
        render({ source });

        expect(container.innerHTML).toBe('');
        expect(youtube.props).toBeUndefined();
    });

    it('loads a muted autoplay playlist on the privacy-enhanced host without a video ID', () => {
        render({ source: playlist });

        expect(youtube.props?.opts).toEqual({
            width: '100%',
            height: '100%',
            host: 'https://www.youtube-nocookie.com',
            playerVars: {
                listType: 'playlist',
                list: listId,
                autoplay: 1,
                mute: 1,
                controls: 0,
                disablekb: 1,
                playsinline: 1,
                loop: 1,
                modestbranding: 1,
                rel: 0,
                iv_load_policy: 3,
                fs: 0,
                origin: window.location.origin,
            },
        });
        expect(youtube.props).not.toHaveProperty('videoId');
    });

    it.each([
        { videoIds: [firstId, secondId, thirdId], queuedIds: `${secondId},${thirdId}` },
        { videoIds: [firstId], queuedIds: firstId },
    ])('loads and loops the video IDs $videoIds', ({ videoIds, queuedIds }) => {
        render({ source: { type: 'videos', videoIds } });

        expect(youtube.props).toMatchObject({
            videoId: firstId,
            opts: {
                playerVars: {
                    playlist: queuedIds,
                    autoplay: 1,
                    mute: 1,
                    controls: 0,
                    disablekb: 1,
                    playsinline: 1,
                    loop: 1,
                    modestbranding: 1,
                    rel: 0,
                    iv_load_policy: 3,
                    fs: 0,
                    origin: window.location.origin,
                },
            },
        });
        expect(youtube.props?.opts).not.toHaveProperty('playerVars.listType');
        expect(youtube.props?.opts).not.toHaveProperty('playerVars.list');
    });

    it('renders an inert, full-size background with a dim overlay beside the embed wrapper', () => {
        render({ source: playlist, className: 'idle-test-class' });

        const background = container.firstElementChild;
        expect(background).not.toBeNull();
        ok(background);
        expect(background.getAttribute('data-testid')).toBe('idle-background-player');
        expect(background.getAttribute('aria-hidden')).toBe('true');
        expect(background.hasAttribute('inert')).toBe(true);
        expect([...background.classList]).toEqual(
            expect.arrayContaining([
                'pointer-events-none',
                'absolute',
                'inset-0',
                'overflow-hidden',
                'idle-test-class',
            ]),
        );
        const overlay = [...background.children].find((child) =>
            child.classList.contains('bg-black/60'),
        );
        ok(overlay, 'Expected a dim overlay');
        expect([...overlay.classList]).toEqual(expect.arrayContaining(['absolute', 'inset-0']));
        expect(
            [...background.children].some(
                (child) => child !== overlay && child.querySelector('[data-fake-youtube]'),
            ),
        ).toBe(true);
    });

    it('renders nothing and reports failure once after every playlist item errors', () => {
        const onFailure = vi.fn();
        render({ source: playlist, onFailure });
        const { onReady, onError } = youtube.props ?? {};
        expect(youtube.props).toEqual(expect.objectContaining({
            onReady: expect.any(Function),
            onError: expect.any(Function),
        }));
        ok(onReady && onError, 'Expected ready and error handlers on the YouTube embed');
        const player = makePlayer();
        act(() => onReady({ target: player }));
        expect(player.mute).toHaveBeenCalledOnce();

        act(() => onError({ target: player, data: 100 }));
        expect(container.querySelector('[data-fake-youtube]')).not.toBeNull();
        expect(onFailure).not.toHaveBeenCalled();

        player.getPlaylistIndex.mockReturnValue(1);
        act(() => onError({ target: player, data: 150 }));
        expect(container.innerHTML).toBe('');
        act(() => onError({ target: player, data: 101 }));
        expect(onFailure).toHaveBeenCalledOnce();
    });

    it('stops the player on unmount', () => {
        render({ source: playlist });
        const onReady = youtube.props?.onReady;
        expect(onReady).toEqual(expect.any(Function));
        ok(onReady, 'Expected a ready handler on the YouTube embed');
        const player = makePlayer();
        act(() => onReady({ target: player }));

        unmount();

        expect(player.stopVideo).toHaveBeenCalledOnce();
    });

    it.each(['idle-background-player.tsx', 'idle-playlist-controller.ts'])(
        'keeps %s free of shared player state, backdrop effects, and unmuting',
        (file) => {
            const sourceUrl = new NodeURL(
                `../../../../src/components/player/idle-background/${file}`,
                import.meta.url,
            );
            const source = readFileSync(fileURLToPath(sourceUrl), 'utf8');

            for (const forbidden of [
                'youtubeStore',
                'backdrop-filter',
                'backdrop-blur',
                'unMute',
                'unmute(',
            ]) {
                expect(source).not.toContain(forbidden);
            }
        },
    );
});
