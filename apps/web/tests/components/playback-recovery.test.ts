// @vitest-environment happy-dom
import { normalizePersistedRoom, type PersistedRoom, type RawClientMessage } from '@vkara/room';
import type { YouTubeVideo } from '@vkara/youtube';
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { YouTubeProps } from 'react-youtube';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ActionFeedbackHost } from '@/components/action-feedback';
import { PlayerColumn } from '@/components/pages/youtube/PlayerColumn';
import { VideoHistory } from '@/components/pages/youtube/VideoHistory';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
    TikTokPhotoNavigationBar,
    useTikTokPhotoIndex,
} from '@/components/pages/youtube/tiktok-photo-controls';
import { usePlayerAction } from '@/hooks/use-player-action';
import { toast } from '@/hooks/use-toast';
import { cancelPendingQueueAdd } from '@/lib/queue-action-feedback';
import { resetPlaybackSyncForTests } from '@/lib/youtube-playback-sync';
import { useActionFeedbackStore } from '@/store/action-feedback-store';
import { useCountdownStore } from '@/store/countdownTimersStore';
import { useWebSocketStore } from '@/store/websocketStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const send = vi.fn<(message: RawClientMessage) => string>();
const changeLocale = vi.fn();
const openSettings = vi.fn();
let embed: YouTubeProps;

vi.mock('@/providers/websocket-provider', () => ({
    useWebSocket: () => ({ connectionStatus: 'OPEN', ensureConnectedAndSend: send }),
}));
vi.mock('@/locales/client', () => ({
    useCurrentLocale: () => 'en',
    useI18n: () => String,
    useScopedI18n: () => String,
}));
vi.mock('@/hooks/use-change-locale', () => ({ useChangeLocale: () => changeLocale }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), prefetch: vi.fn() }) }));
vi.mock('next/image', () => ({ default: ({ alt }: { alt: string }) => h('img', { alt }) }));
vi.mock('react-qrcode-logo', () => ({ QRCode: () => null }));
vi.mock('react-youtube', () => ({
    default: (props: YouTubeProps) => {
        embed = props;
        return h('div', { 'data-youtube-video': props.videoId });
    },
}));

const song: YouTubeVideo = {
    id: 'abcdefghijk',
    title: 'First song',
    url: 'https://www.youtube.com/watch?v=abcdefghijk',
    type: 'video',
    duration: 100,
    duration_formatted: '1:40',
    uploadedAt: '',
    views: 0,
    channels: [],
    thumbnails: [],
};
const next: YouTubeVideo = { ...song, id: 'lmnopqrstuv', title: 'Second song' };
const photo: YouTubeVideo = {
    ...song,
    id: '1234567890123456789',
    title: 'Photo album',
    source: 'tiktok',
    type: 'photo',
    url: 'https://www.tiktok.com/@artist/photo/1234567890123456789',
    tiktokImageCount: 3,
};

let root: Root;
let container: HTMLElement;

function setRoom(patch: Partial<PersistedRoom> = {}) {
    act(() =>
        useYouTubeStore.setState({
            room: normalizePersistedRoom({
                id: '1234',
                playingNow: song,
                currentTime: 32,
                autoPlayNext: false,
                ...patch,
            }),
        }),
    );
}

async function render(element: React.ReactElement) {
    await act(async () => root.render(element));
    await act(() => vi.dynamicImportSettled());
}

function findButton(name: string) {
    return Array.from(document.querySelectorAll('button')).find(
        (item) => (item.getAttribute('aria-label') ?? item.textContent?.trim()) === name,
    );
}

function button(name: string) {
    const item = findButton(name);
    if (!item) throw new Error(`Missing button: ${name}`);
    return item;
}

async function click(element: HTMLElement) {
    await act(async () => element.click());
}

function playerColumn(props: Partial<React.ComponentProps<typeof PlayerColumn>> = {}) {
    return h(PlayerColumn, {
        effectiveLayoutMode: 'player',
        isTvViewport: false,
        hasFinePointer: true,
        onOpenSettingsAction: openSettings,
        ...props,
    });
}

function tiktokMessage(type: string, value?: unknown) {
    const iframe = container.querySelector<HTMLIFrameElement>('iframe[title^="TikTok video"]');
    if (!iframe) throw new Error('Missing TikTok iframe');
    if (!iframe.contentWindow) Object.defineProperty(iframe, 'contentWindow', { value: { postMessage: vi.fn() } });
    act(() =>
        window.dispatchEvent(
            new MessageEvent('message', {
                source: iframe.contentWindow,
                data: { type, value, 'x-tiktok-player': true },
            }),
        ),
    );
}

function connectIframe(state = YT.PlayerState.PAUSED, currentTime = 12) {
    const api = {
        getPlayerState: () => state,
        getCurrentTime: () => currentTime,
        setVolume: vi.fn(),
        setPlaybackQuality: vi.fn(),
        seekTo: vi.fn(),
        playVideo: vi.fn(() => {
            state = YT.PlayerState.PLAYING;
        }),
        pauseVideo: vi.fn(() => {
            state = YT.PlayerState.PAUSED;
        }),
        loadVideoById: vi.fn(),
        cueVideoById: vi.fn(),
        getOption: vi.fn(() => [{ languageCode: 'es', displayName: 'Spanish' }]),
        setOption: vi.fn(),
    };
    const target = api as unknown as YT.Player;
    act(() => embed.onReady?.({ target, data: undefined }));
    return {
        ...api,
        target,
        change(value: YT.PlayerState) {
            state = value;
            act(() => embed.onStateChange?.({ target, data: value }));
        },
    };
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('YT', {
        PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
    });
    useYouTubeStore.setState({ layoutMode: 'player', layoutModeSource: 'user' });
    useWebSocketStore.setState({
        connectionStatus: 'OPEN',
        connectionEpoch: 1,
        roomSessionEpoch: 1,
        sendMessage: send,
    });
    container = document.body.appendChild(document.createElement('main'));
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    cancelPendingQueueAdd({ dismissVisible: true });
    useActionFeedbackStore.setState(useActionFeedbackStore.getInitialState());
    useCountdownStore.getState().reset();
    useWebSocketStore.setState(useWebSocketStore.getInitialState());
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    resetPlaybackSyncForTests();
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it('restores a room anchor and reuses the YouTube iframe across TikTok and the next song', async () => {
    setRoom({ volume: 27, isPlaying: true });
    await render(playerColumn());
    const api = connectIframe();
    expect(api.setVolume).toHaveBeenCalledWith(27);
    expect(api.seekTo).toHaveBeenCalledWith(32, true);
    expect(api.playVideo).toHaveBeenCalledOnce();
    const youtube = () => container.querySelector('[data-youtube-video]');
    const iframe = youtube();
    expect(iframe?.getAttribute('data-youtube-video')).toBe(song.id);

    setRoom({ playingNow: photo, isPlaying: true });
    await act(() => vi.dynamicImportSettled());
    expect(iframe?.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(api.pauseVideo).toHaveBeenCalledOnce();
    act(() => embed.onError?.({ target: api.target, data: 101 }));
    expect(send).not.toHaveBeenCalledWith({ type: 'skipUnplayableVideo', videoId: photo.id });
    tiktokMessage('onPlayerError');
    tiktokMessage('onPlayerError');
    expect(send.mock.calls.flat()).toEqual([{ type: 'skipUnplayableVideo', videoId: photo.id }]);

    setRoom({ playingNow: next, currentTime: 0, isPlaying: false });
    expect(api.cueVideoById).toHaveBeenCalledWith(next.id);
    expect(youtube()).toBe(iframe);
    expect(iframe?.closest('[aria-hidden="true"]')).toBeNull();

    setRoom({ playingNow: null });
    expect(youtube()).toBeNull();
    expect(useYouTubeStore.getState().player).toBeNull();
});

it('does not advance a TikTok track when the hidden YouTube iframe reports an end', async () => {
    setRoom({ videoQueue: [next], isPlaying: true });
    await render(playerColumn());
    const api = connectIframe(YT.PlayerState.PLAYING);

    setRoom({ playingNow: photo, videoQueue: [next], isPlaying: true });
    await act(() => vi.dynamicImportSettled());
    api.change(YT.PlayerState.ENDED);

    expect(container.querySelector('[role="timer"]')).toBeNull();
    act(() => vi.advanceTimersByTime(5_000));
    expect(send).not.toHaveBeenCalledWith({ type: 'videoFinished' });
});

it('cancels a stale next-up countdown on track change and finishes the new track only once', async () => {
    setRoom({ videoQueue: [next] });
    await render(playerColumn());
    const api = connectIframe();
    api.change(YT.PlayerState.ENDED);
    expect(container.querySelector('[role="timer"]')?.textContent).toBe('5s');
    expect(container.textContent).toContain(next.title);

    setRoom({ playingNow: next, videoQueue: [song], currentTime: 0 });
    act(() => vi.advanceTimersByTime(5_000));
    expect(container.querySelector('[role="timer"]')).toBeNull();
    expect(send).not.toHaveBeenCalledWith({ type: 'videoFinished' });

    api.change(YT.PlayerState.ENDED);
    expect(container.textContent).toContain(song.title);
    act(() => vi.advanceTimersByTime(10_000));
    expect(send.mock.calls.flat().filter((message) => message.type === 'videoFinished')).toEqual([
        { type: 'videoFinished' },
    ]);
});

it('does not start a next-up countdown when a live stream ends', async () => {
    setRoom({ playingNow: { ...song, isLive: true }, videoQueue: [next] });
    await render(playerColumn());
    connectIframe().change(YT.PlayerState.ENDED);
    act(() => vi.advanceTimersByTime(10_000));
    expect(container.querySelector('[role="timer"]')).toBeNull();
    expect(send).not.toHaveBeenCalledWith({ type: 'videoFinished' });
});

it('applies room captions and publishes iframe tracks for the current song', async () => {
    const track = { languageCode: 'es', displayName: 'Spanish' };
    setRoom({ captionsEnabled: true, captionsLanguage: 'es', captionTracks: [track] });
    await render(playerColumn());
    const api = connectIframe(YT.PlayerState.PAUSED, 32);
    expect(api.seekTo).not.toHaveBeenCalled();
    expect(api.setOption).toHaveBeenLastCalledWith('captions', 'track', track);
    act(() => vi.advanceTimersByTime(0));
    expect(send).toHaveBeenCalledExactlyOnceWith({
        type: 'syncCaptionTracks',
        videoId: song.id,
        tracks: [track],
    });

    setRoom({ captionsEnabled: false });
    expect(api.setOption).toHaveBeenLastCalledWith('captions', 'track', {});
});

it('reconciles buffering and ending against the room without echoing a server pause', async () => {
    setRoom({ currentTime: 0 });
    await render(playerColumn());
    const api = connectIframe();
    api.change(YT.PlayerState.BUFFERING);
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'play' });
    expect(useYouTubeStore.getState().room?.isPlaying).toBe(true);
    api.change(YT.PlayerState.ENDED);
    expect(send).toHaveBeenLastCalledWith({ type: 'pause', observation: { playbackEpoch: 0, revision: 0 } });
    expect(useYouTubeStore.getState().room?.isPlaying).toBe(false);

    setRoom({ currentTime: 0, isPlaying: true });
    expect(api.playVideo).toHaveBeenCalledOnce();
    api.pauseVideo.mockClear();
    setRoom({ currentTime: 0, isPlaying: false });
    expect(api.pauseVideo).toHaveBeenCalledOnce();
    api.change(YT.PlayerState.PAUSED);
    expect(send.mock.calls.flat()).toEqual([{ type: 'play' }, { type: 'pause', observation: { playbackEpoch: 0, revision: 0 } }]);
});

it('ignores late iframe state and error events after the room is cleared', async () => {
    setRoom({ videoQueue: [next] });
    await render(playerColumn());
    const api = connectIframe();
    const onError = embed.onError;
    setRoom({ playingNow: null });
    api.change(YT.PlayerState.CUED);
    api.change(YT.PlayerState.ENDED);
    act(() => onError?.({ target: api.target, data: 101 }));
    act(() => vi.advanceTimersByTime(5_000));
    expect(container.querySelector('[role="timer"]')).toBeNull();
    expect(send).not.toHaveBeenCalled();
});

it('skips a blocked YouTube song once and re-arms the error handler for a replacement', async () => {
    setRoom();
    await render(playerColumn());
    const { target } = connectIframe();
    const error = (data: Parameters<NonNullable<YouTubeProps['onError']>>[0]['data']) =>
        act(() => embed.onError?.({ target, data }));

    error(153);
    expect(send).not.toHaveBeenCalled();
    error(101);
    error(150);
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'skipUnplayableVideo', videoId: song.id });
    setRoom({ playingNow: next });
    error(100);
    expect(send.mock.calls.flat()).toEqual([
        { type: 'skipUnplayableVideo', videoId: song.id },
        { type: 'skipUnplayableVideo', videoId: next.id },
    ]);
});

it('advances a finished TikTok video to the pending autoplay candidate', async () => {
    const clip = { ...photo, type: 'video' };
    setRoom({
        playingNow: clip,
        autoPlayNext: true,
        autoPlayCandidate: { forVideoId: clip.id, video: next },
    });
    await render(playerColumn({ isTvViewport: true, hasFinePointer: false }));
    tiktokMessage('onStateChange', 0);
    expect(container.textContent).toContain(next.title);
    expect(container.querySelector('[role="timer"]')?.textContent).toBe('5s');
    act(() => vi.advanceTimersByTime(5_000));
    expect(send.mock.calls.flat()).toEqual([{ type: 'videoFinished' }]);
});

it('offers a phone-remote escape from a narrow player and an explicit room creation in the idle lobby', async () => {
    vi.stubGlobal('innerWidth', 390);
    useYouTubeStore.getState().enterTvLobby();
    await render(playerColumn({ isTvViewport: true, hasFinePointer: false }));

    expect(container.textContent).toContain('tvIdleModeHint');
    expect(findButton('youtubePage.layoutBothAria')).toBeUndefined();
    await click(button('createButton'));
    expect(send).toHaveBeenCalledWith({
        type: 'createRoom',
        password: undefined,
        isTvClient: true,
    });
    await click(button('youtubePage.layoutRemoteDesc'));
    expect(useYouTubeStore.getState().layoutMode).toBe('remote');
});

it('coalesces repeated feedback, replaces it on a new action, and hides it on expiry', async () => {
    await render(h(ActionFeedbackHost));
    const host = container.querySelector('[aria-live="polite"]');
    const status = () => container.querySelector('[role="status"]');
    expect(host?.getAttribute('aria-hidden')).toBe('true');
    expect(host?.className).toContain('top-[var(--vkara-toast-top)]');
    expect(status()).toBeNull();

    act(() => toast({ title: 'Queued', description: song.title, variant: 'success' }));
    expect(host?.getAttribute('aria-hidden')).toBe('false');
    expect(status()?.textContent).toBe(`Queued${song.title}`);
    act(() => vi.advanceTimersByTime(1_500));
    act(() => toast({ title: 'Queued', description: next.title, variant: 'success' }));
    expect(status()?.textContent).toBe(`Queued\u00d72${next.title}`);
    act(() => vi.advanceTimersByTime(700));
    expect(status()).not.toBeNull();

    act(() => useYouTubeStore.setState({ layoutMode: 'remote' }));
    expect(host?.className).toContain('bottom-[var(--vkara-toast-bottom)]');
    act(() => toast({ title: 'Already queued', variant: 'warning' }));
    expect(status()?.textContent).toBe('Already queued');
    act(() => toast({ title: 'Playing next', variant: 'info', duration: 100 }));
    expect(status()?.textContent).toBe('Playing next');
    act(() => vi.advanceTimersByTime(100));
    expect(host?.getAttribute('aria-hidden')).toBe('true');
    expect(status()).toBeNull();
});

it('shows an empty history search shortcut and sends row actions and confirmed clearing', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(640);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(360);
    useYouTubeStore.setState({ currentTab: 'history', layoutMode: 'remote' });
    await render(h(TooltipProvider, null, h(VideoHistory)));
    expect(container.textContent).toContain('noHistory');
    expect(findButton('clearHistory')).toBeUndefined();
    await click(button('searchCta'));
    expect(useYouTubeStore.getState().currentTab).toBe('search');

    setRoom({ historyQueue: [next] });
    const row = Array.from(container.querySelectorAll<HTMLElement>('[role="button"]')).find(
        (item) => item.textContent?.includes(next.title),
    );
    if (!row) throw new Error('Missing history row');
    for (const name of ['playNowShort', 'addToQueueShort', 'playNextShort']) {
        await click(row);
        await click(button(name));
        expect(findButton(name)).toBeUndefined();
    }
    await click(button('clearHistory'));
    await click(button('cancel'));
    expect(send.mock.calls.flat()).toEqual([
        { type: 'playNow', video: next },
        { type: 'addVideo', video: next },
        { type: 'addVideoAndMoveToTop', video: next },
    ]);
    await click(button('clearHistory'));
    await click(button('confirm'));
    expect(send).toHaveBeenCalledTimes(4);
    expect(send).toHaveBeenLastCalledWith({ type: 'clearHistory' });
});

it('shows the photo counter and sends bounded previous and next commands for the active album', async () => {
    function PhotoControls({ active }: { active: boolean }) {
        const { index, maxIndex } = useTikTokPhotoIndex(active);
        const { handleTikTokPhotoNavigate } = usePlayerAction();
        return h(TikTokPhotoNavigationBar, {
            index,
            maxIndex,
            prevLabel: 'Previous photo',
            nextLabel: 'Next photo',
            onNavigateAction: handleTikTokPhotoNavigate,
        });
    }
    const counter = () => container.querySelector('[role="group"]')?.getAttribute('aria-label');
    setRoom({ playingNow: photo });
    await render(h(PhotoControls, { active: true }));
    expect(counter()).toBe('1 / 3');
    expect(button('Previous photo').disabled).toBe(true);
    await click(button('Next photo'));
    expect(counter()).toBe('2 / 3');
    await click(button('Previous photo'));
    expect(counter()).toBe('1 / 3');

    setRoom({ playingNow: photo, tiktokPhotoIndex: 13, tiktokPhotoMaxIndex: 13 });
    expect(counter()).toBe('14 / 14');
    expect(button('Next photo').disabled).toBe(true);
    expect(container.querySelector<HTMLElement>('[style*="width"]')?.style.width).toBe('100%');
    await click(button('Next photo'));
    expect(send.mock.calls.flat()).toEqual([
        { type: 'tiktokNavigatePhoto', index: 1, videoId: photo.id },
        { type: 'tiktokNavigatePhoto', index: 0, videoId: photo.id },
    ]);

    await render(h(PhotoControls, { active: false }));
    expect(counter()).toBe('1');
    expect(button('Next photo').disabled).toBe(false);
});
