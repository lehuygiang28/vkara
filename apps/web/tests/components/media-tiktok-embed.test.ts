// @vitest-environment happy-dom
import React, { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TikTokTvEmbed } from '@/components/pages/youtube/tiktok-tv-embed';

vi.mock('@/lib/tiktok-playback-sync', async (load) => ({
    ...await load<typeof import('@/lib/tiktok-playback-sync')>(),
    buildTikTokPlayerSrc: () => undefined,
}));

it('synchronizes the iframe on ready, defers pause, and handles a single end per video', () => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    const root = createRoot(document.body.appendChild(document.createElement('main')));
    const props = { videoId: 'one', autoplay: true, volume: 0, startSeconds: 20, onReadyAction: vi.fn(), onEndedAction: vi.fn(), onPlayerErrorAction: vi.fn(), onPlayingChangeAction: vi.fn() };
    function message(type: string, value?: number, source = document.querySelector('iframe')?.contentWindow) {
        window.dispatchEvent(new MessageEvent('message', { source, data: { 'x-tiktok-player': true, type, value } }));
    }
    try {
        act(() => root.render(h(TikTokTvEmbed, props)));
        const frame = document.querySelector('iframe');
        if (!frame) throw new Error('Missing player');
        const postMessage = vi.fn();
        Object.defineProperty(frame, 'contentWindow', { configurable: true, value: { postMessage } });
        frame.dispatchEvent(new Event('load'));
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'onPlayerReady' } }));
        expect(props.onReadyAction).not.toHaveBeenCalled();
        message('onPlayerReady');
        expect(props.onReadyAction).toHaveBeenCalledOnce();
        for (const command of [{ type: 'seekTo', value: 20 }, { type: 'play' }, { type: 'mute' }]) {
            expect(postMessage).toHaveBeenCalledWith(expect.objectContaining(command), '*');
        }
        act(() => root.render(h(TikTokTvEmbed, { ...props, autoplay: false })));
        expect(document.querySelector('iframe')).toBe(frame);
        expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'pause' }), '*');
        message('onStateChange', 2);
        message('onStateChange', 1);
        vi.advanceTimersByTime(100);
        expect(props.onPlayingChangeAction.mock.calls).toEqual([[{ playing: true }]]);
        message('onStateChange', 2);
        vi.advanceTimersByTime(100);
        expect(props.onPlayingChangeAction).toHaveBeenLastCalledWith({ playing: false, pausedWhileHidden: false });
        message('onStateChange', 0);
        message('onStateChange', 0);
        expect(props.onEndedAction).toHaveBeenCalledOnce();
        message('onPlayerError');
        act(() => root.render(h(TikTokTvEmbed, { videoId: 'two', autoplay: false, closedCaption: true, onEndedAction: props.onEndedAction })));
        const replacement = document.querySelector('iframe');
        if (!replacement) throw new Error('Missing replacement player');
        expect(replacement).not.toBe(frame);
        Object.defineProperty(replacement, 'contentWindow', { configurable: true, value: { postMessage: vi.fn() } });
        message('onPlayerReady');
        message('onStateChange', 0, frame.contentWindow);
        expect(props.onEndedAction).toHaveBeenCalledOnce();
        message('onStateChange', 0);
        expect(props.onEndedAction).toHaveBeenCalledTimes(2);
        act(() => root.render(null));
        message('onPlayerError');
        expect(props.onPlayerErrorAction).toHaveBeenCalledOnce();
    } finally {
        act(() => root.unmount());
        document.body.replaceChildren();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    }
});
