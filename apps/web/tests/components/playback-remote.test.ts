// @vitest-environment happy-dom
import { normalizePersistedRoom, type PersistedRoom, type RawClientMessage } from '@vkara/room';
import type { YouTubeVideo } from '@vkara/youtube';
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { toast as sonner } from 'sonner';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ConnectionStatusToast } from '@/components/connection-status-toast';
import { MobileBottomNav } from '@/components/pages/youtube/MobileBottomNav';
import { PlayerControls } from '@/components/pages/youtube/PlayerControls';
import { PlayerControlsTabs } from '@/components/pages/youtube/PlayerControlsTabs';
import { RemoteShell } from '@/components/pages/youtube/RemoteShell';
import { RemoteChromeProvider } from '@/components/pages/youtube/remote-chrome/provider';
import { VideoCabinet } from '@/components/pages/youtube/VideoCabinet';
import { TooltipProvider } from '@/components/ui/tooltip';
import { REMOTE_CHROME_DATASET } from '@/lib/remote-chrome';
import { SESSION_NOT_READY_TOAST_ID } from '@/lib/session-toast';
import { resetPlaybackSyncForTests } from '@/lib/youtube-playback-sync';
import { useCabinetStore } from '@/store/cabinetStore';
import { useWebSocketStore } from '@/store/websocketStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const send = vi.fn<(message: RawClientMessage) => string>();
const ready = async () => true;
vi.mock('@/providers/websocket-provider', () => ({
    useWebSocket: () => ({ ensureConnectedAndSend: send }),
}));
vi.mock('@/hooks/use-room-session-ready', () => ({ useWaitForRoomSession: () => ready }));
vi.mock('@/hooks/use-viewport-layout', () => ({
    useEffectiveLayoutMode: () => ({ effectiveLayoutMode: 'remote' }),
}));
vi.mock('@/locales/client', () => ({
    useCurrentLocale: () => 'en',
    useScopedI18n: () => String,
    useI18n: () => (key: string, params?: { count: number }) =>
        params ? `${key}: ${params.count}` : key,
}));
vi.mock('@/components/curated-playlists/curated-remote-overlays', () => ({
    CuratedRemoteOverlays: () => null,
}));
vi.mock('@/components/curated-playlists/curated-playlists-panel', () => ({
    CuratedPlaylistsPanel: () => null,
}));
vi.mock('@/components/pages/youtube/VideoSearch', () => ({
    VideoSearch: () => h('h1', null, 'Search panel'),
}));
vi.mock('@/components/pages/youtube/RoomSettings', () => ({
    RoomSettings: () => h('h1', null, 'Settings panel'),
}));
vi.mock('next/image', () => ({ default: ({ alt }: { alt: string }) => h('img', { alt }) }));

const song: YouTubeVideo = {
    id: 'abcdefghijk',
    title: 'Evening Song',
    url: 'https://www.youtube.com/watch?v=abcdefghijk',
    type: 'video',
    duration: 60,
    duration_formatted: '1:00',
    uploadedAt: '',
    views: 0,
    channels: [],
    thumbnails: [],
};
const next: YouTubeVideo = {
    ...song,
    id: 'lmnopqrstuv',
    title: 'Second Song',
    url: 'https://www.youtube.com/watch?v=lmnopqrstuv',
};

let root: Root;

function setRoom(patch: Partial<PersistedRoom> = {}) {
    act(() =>
        useYouTubeStore.setState({
            room: normalizePersistedRoom({
                id: '1234',
                playingNow: song,
                currentTime: 8,
                ...patch,
            }),
        }),
    );
}

function findButton(name: string) {
    return Array.from(document.querySelectorAll('button')).find(
        (button) =>
            !button.closest('[aria-hidden="true"]') &&
            (button.getAttribute('aria-label') ?? button.textContent?.trim()) === name,
    );
}

function button(name: string) {
    const target = findButton(name);
    if (!target) throw new Error(`No visible button named ${name}`);
    return target;
}

async function click(target: HTMLElement) {
    await act(async () => target.click());
    await act(() => vi.dynamicImportSettled());
}

async function press(target: HTMLElement, key: string) {
    await act(async () => {
        target.focus();
        target.dispatchEvent(
            new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
        );
    });
}

function menuItem(role: 'menuitem' | 'menuitemradio', name: string) {
    const target = Array.from(document.querySelectorAll<HTMLElement>(`[role="${role}"]`)).find(
        (item) => item.textContent?.trim() === name,
    );
    if (!target) throw new Error(`No ${role} named ${name}`);
    return target;
}

async function render(component: React.ReactElement) {
    await act(async () => root.render(component));
    await act(() => vi.dynamicImportSettled());
}

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    // Happy DOM does not measure layout; give the queue virtualizer a visible viewport.
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(640);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(360);
    send.mockClear();
    useYouTubeStore.setState({ currentTab: 'search', volume: 37 });
    useWebSocketStore.setState({ connectionStatus: 'OPEN', sendMessage: send });
    setRoom();
    root = createRoot(document.body.appendChild(document.createElement('main')));
});

afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    useCabinetStore.setState(useCabinetStore.getInitialState());
    useWebSocketStore.setState(useWebSocketStore.getInitialState());
    resetPlaybackSyncForTests();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('plays, pauses, clamps skip-back to zero, replays, and enables Next only with a queue', async () => {
    await render(h(PlayerControls, { variant: 'panel' }));
    expect(button('next').disabled).toBe(true);
    await click(button('next'));
    expect(send).not.toHaveBeenCalled();

    await click(button('play'));
    await click(button('pause'));
    act(() => useYouTubeStore.getState().handleServerMessage({ type: 'pause' }, String));
    await click(button('skipBack10'));
    await click(button('skipForward10'));
    await click(button('replay'));
    expect(button('pause').disabled).toBe(false);

    setRoom({ videoQueue: [next] });
    expect(button('next').disabled).toBe(false);
    await click(button('next'));
    expect(send.mock.calls.flat()).toEqual([
        { type: 'play' },
        { type: 'pause', observation: { playbackEpoch: 0, revision: 0 }, requiresAck: false },
        { type: 'seek', time: 0, commandId: expect.any(String), playbackEpoch: 0 },
        { type: 'seek', time: 10, commandId: expect.any(String), playbackEpoch: 0 },
        { type: 'replay', commandId: expect.any(String), playbackEpoch: 0 },
        { type: 'nextVideo' },
    ]);
});

it('disables idle transport and restores the previous nonzero volume after muting', async () => {
    setRoom({ playingNow: null });
    await render(h(PlayerControls, { variant: 'panel' }));
    for (const label of ['play', 'replay', 'skipBack10', 'skipForward10', 'captionsMenu']) {
        expect(button(label).disabled).toBe(true);
    }

    setRoom();
    await click(button('mute'));
    expect(useYouTubeStore.getState().volume).toBe(0);
    await click(button('unmute'));
    expect(useYouTubeStore.getState().volume).toBe(37);
    expect(send.mock.calls.flat()).toEqual([
        { type: 'setVolume', volume: 0 },
        { type: 'setVolume', volume: 37 },
    ]);
});

it('disables transport before joining and switches from Pause to Play on the room broadcast', async () => {
    act(() => useYouTubeStore.setState({ room: null, volume: 0 }));
    await render(h(PlayerControls));
    for (const label of ['play', 'replay', 'next', 'captionsMenu']) {
        expect(button(label).disabled).toBe(true);
    }
    expect(button('unmute')).toBeDefined();
    await click(button('play'));
    expect(send).not.toHaveBeenCalled();

    setRoom({ isPlaying: true });
    await click(button('pause'));
    expect(button('pause').disabled).toBe(false);
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'pause', observation: { playbackEpoch: 0, revision: 0 }, requiresAck: false });
    act(() => useYouTubeStore.getState().handleServerMessage({ type: 'pause' }, String));
    expect(button('play').disabled).toBe(false);
});

it.each(['bar', 'panel'] as const)(
    'uses TikTok sound and caption toggles in the %s',
    async (variant) => {
        const video = { ...song, url: 'https://www.tiktok.com/@artist/video/1234567890123456789' };
        setRoom({ playingNow: video });
        await render(h(PlayerControls, { variant }));
        expect(document.querySelector('[aria-label="volume"]')).toBeNull();
        expect(button('captionsMenu').getAttribute('aria-pressed')).toBe('false');
        await click(button('captionsMenu'));
        await click(button('tiktokSoundOn'));
        expect(button('tiktokSoundOff').getAttribute('aria-pressed')).toBe('false');
        await click(button('tiktokSoundOff'));

        setRoom({
            playingNow: { ...video, type: 'photo', url: video.url.replace('/video/', '/photo/') },
        });
        expect(button('captionsMenu').disabled).toBe(true);
        await click(button('captionsMenu'));
        expect(send.mock.calls.flat()).toEqual([
            { type: 'setCaptionsEnabled', enabled: true },
            { type: 'setVolume', volume: 0 },
            { type: 'setVolume', volume: 100 },
        ]);
    },
);

it('never offers tracks from the previous song and distinguishes loading from no captions', async () => {
    setRoom({
        captionTracksVideoId: next.id,
        captionTracks: [{ languageCode: 'en', displayName: 'English' }],
    });
    await render(h(PlayerControls));
    await press(button('captionsMenu'), 'Enter');
    expect(document.querySelector('[role="menu"]')?.textContent).toContain('captionsTracksLoading');
    expect(document.querySelector('[role="menu"]')?.textContent).not.toContain('English');

    setRoom({ captionTracksVideoId: song.id, captionTracks: [] });
    expect(document.querySelector('[role="menu"]')?.textContent).toContain('captionsNoTracks');
    expect(menuItem('menuitemradio', 'captionsOffOption').getAttribute('aria-checked')).toBe(
        'true',
    );
    expect(send).not.toHaveBeenCalled();
});

it('enables captions on the first language choice, then changes language or turns captions off', async () => {
    const tracks = [
        { languageCode: 'en', displayName: 'English' },
        { languageCode: 'es', displayName: 'Spanish', kind: 'asr' },
    ];
    const captionRoom = { captionTracksVideoId: song.id, captionTracks: tracks };
    setRoom(captionRoom);
    await render(h(PlayerControls));

    await press(button('captionsMenu'), 'Enter');
    await click(menuItem('menuitemradio', 'Spanish (auto)'));
    setRoom({ ...captionRoom, captionsEnabled: true, captionsLanguage: 'es' });
    await press(button('captionsMenu'), 'Enter');
    expect(menuItem('menuitemradio', 'Spanish (auto)').getAttribute('aria-checked')).toBe('true');
    await click(menuItem('menuitemradio', 'English'));
    setRoom({ ...captionRoom, captionsEnabled: true, captionsLanguage: 'en' });
    await press(button('captionsMenu'), 'Enter');
    await click(menuItem('menuitemradio', 'captionsOffOption'));

    expect(send.mock.calls.flat()).toEqual([
        { type: 'setCaptionsLanguage', languageCode: 'es' },
        { type: 'setCaptionsEnabled', enabled: true },
        { type: 'setCaptionsLanguage', languageCode: 'en' },
        { type: 'setCaptionsEnabled', enabled: false },
    ]);
});

it('previews a scrub during a drag, sends one seek on release, and follows room updates', async () => {
    useYouTubeStore.setState({ currentTab: 'controls' });
    await render(h(RemoteShell));
    const progress = () => document.querySelector<HTMLElement>('[aria-label="playbackProgress"]');
    const thumb = () => document.querySelector<HTMLElement>('[role="slider"][aria-valuemax="60"]');

    const slider = progress();
    if (!slider) throw new Error('Missing playback slider');
    expect(slider.getAttribute('aria-valuetext')).toBe('0:08');
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 120, 10));
    vi.spyOn(slider, 'hasPointerCapture').mockReturnValue(true);
    const pointer = (type: string, clientX: number) =>
        act(async () => {
            slider.dispatchEvent(
                new PointerEvent(type, { pointerId: 1, clientX, bubbles: true, cancelable: true }),
            );
        });

    await pointer('pointerdown', 40);
    await pointer('pointermove', 90);
    expect(progress()?.getAttribute('aria-valuetext')).toBe('0:45');
    expect(send).not.toHaveBeenCalled();
    setRoom({ currentTime: 12 });
    expect(progress()?.getAttribute('aria-valuetext')).toBe('0:45');

    await pointer('pointerup', 90);
    expect(progress()?.getAttribute('aria-valuetext')).toBe('0:45');
    expect(send.mock.calls.flat()).toEqual([{ type: 'seek', time: 45, commandId: expect.any(String), playbackEpoch: 0 }]);

    setRoom({ currentTime: 3 });
    expect(progress()?.getAttribute('aria-valuetext')).toBe('0:03');
    expect(thumb()?.getAttribute('aria-valuenow')).toBe('3');
    expect(send).toHaveBeenCalledOnce();
});

it('navigates from the now-playing bar to controls, then back to the queue and through More', async () => {
    setRoom({ videoQueue: [next], isPlaying: true });
    await render(h(RemoteShell));
    expect(button('search').getAttribute('aria-current')).toBe('page');
    expect(button('youtubePage.queueBadgeLabel: 1').textContent).toContain('1');

    await click(button(`nowPlaying: ${song.title}`));
    expect(button('controls').getAttribute('aria-current')).toBe('page');
    expect(findButton(`nowPlaying: ${song.title}`)).toBeUndefined();
    expect(button('pause').disabled).toBe(false);

    await click(button('youtubePage.queueBadgeLabel: 1'));
    expect(button('youtubePage.queueBadgeLabel: 1').getAttribute('aria-current')).toBe('page');
    expect(document.body.textContent).toContain(next.title);
    expect(findButton(`nowPlaying: ${song.title}`)).toBeDefined();

    await press(button('more'), 'Enter');
    await click(menuItem('menuitem', 'settings'));
    expect(document.querySelector('h1')?.textContent).toBe('Settings panel');
    expect(document.querySelector('nav [aria-current="page"]')).toBeNull();
    expect(send).not.toHaveBeenCalled();
});

it('sends queue actions for the selected song and requires confirmation before clearing', async () => {
    setRoom({ videoQueue: [next] });
    useYouTubeStore.setState({ currentTab: 'queue' });
    await render(h(RemoteShell));

    const row = Array.from(document.querySelectorAll<HTMLElement>('[role="button"]')).find((item) =>
        item.textContent?.includes(next.title),
    );
    if (!row) throw new Error(`Missing queue row for ${next.title}`);
    await click(row);
    await click(button('moveToTopShort'));
    await click(row);
    await click(button('remove'));

    await click(button('clearQueue'));
    await click(button('cancel'));
    expect(send.mock.calls.flat()).toEqual([
        { type: 'moveToTop', videoId: next.id },
        { type: 'removeVideoFromQueue', videoId: next.id },
    ]);
    await click(button('clearQueue'));
    await click(button('confirm'));
    expect(send).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenLastCalledWith({ type: 'clearQueue' });
});

it('shows a pending autoplay song only while the queue is empty and lets users leave for search', async () => {
    const candidate = {
        autoPlayNext: true,
        autoPlayCandidate: { forVideoId: song.id, video: next },
    };
    setRoom(candidate);
    useYouTubeStore.setState({ currentTab: 'queue' });
    await render(h(RemoteShell));

    expect(document.body.textContent).toContain('autoPlayBadge');
    expect(document.body.textContent).toContain(next.title);
    const toggle = document.querySelector<HTMLElement>('[role="switch"]');
    if (!toggle) throw new Error('Missing autoplay switch');
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    await click(toggle);
    expect(send.mock.calls.flat()).toEqual([{ type: 'setAutoPlayNext', enabled: false }]);

    setRoom({ ...candidate, videoQueue: [next] });
    expect(document.body.textContent).not.toContain('autoPlayBadge');
    expect(button('youtubePage.queueBadgeLabel: 1').getAttribute('aria-current')).toBe('page');

    setRoom({ autoPlayNext: false });
    expect(document.body.textContent).not.toContain(next.title);
    await click(button('searchCta'));
    expect(document.querySelector('h1')?.textContent).toBe('Search panel');
    expect(button('search').getAttribute('aria-current')).toBe('page');
});

it('uses the empty controls shortcuts and selects a secondary tab by keyboard', async () => {
    setRoom({ playingNow: null });
    useYouTubeStore.setState({ currentTab: 'controls' });
    await render(h(RemoteChromeProvider, {
        mode: REMOTE_CHROME_DATASET.modes.full,
        hasPlaying: false,
        showNowPlayingBar: false,
        children: h(React.Fragment, null, h(PlayerControlsTabs), h(MobileBottomNav)),
    }));

    await click(button('openQueue'));
    expect(button('youtubePage.queueBadgeLabel: 0').getAttribute('aria-current')).toBe('page');
    await click(button('controls'));
    await click(button('openSearch'));
    expect(button('search').getAttribute('aria-current')).toBe('page');

    const trigger = button('more');
    await press(trigger, 'ArrowDown');
    const cabinet = menuItem('menuitem', 'cabinet');
    expect(document.activeElement).toBe(cabinet);
    await press(cabinet, 'ArrowDown');
    const history = menuItem('menuitem', 'history');
    await act(() => vi.waitFor(() => expect(document.activeElement).toBe(history)));
    await press(history, 'Enter');
    expect(useYouTubeStore.getState().currentTab).toBe('history');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await act(() => vi.waitFor(() => expect(document.activeElement).toBe(trigger)));

    await press(trigger, 'Enter');
    await press(menuItem('menuitem', 'cabinet'), 'Enter');
    expect(useYouTubeStore.getState().currentTab).toBe('cabinet');
    await click(button('search'));
    expect(useYouTubeStore.getState().currentTab).toBe('search');
    expect(send).not.toHaveBeenCalled();
});

it('dismisses a redundant session toast only when a sustained outage takes over', async () => {
    vi.useFakeTimers();
    const dismiss = vi.spyOn(sonner, 'dismiss').mockImplementation(id => id ?? 'all');
    const status = () => document.querySelector('[role="status"]');
    const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
    await render(h(ConnectionStatusToast));

    act(() => useWebSocketStore.setState({ connectionStatus: 'CONNECTING' }));
    advance(499);
    expect(status()?.closest('[aria-hidden="true"]')).not.toBeNull();
    act(() => useWebSocketStore.setState({ connectionStatus: 'OPEN' }));
    advance(800);
    expect(dismiss).not.toHaveBeenCalled();

    act(() => useWebSocketStore.setState({ connectionStatus: 'CONNECTING' }));
    advance(500);
    expect(dismiss).toHaveBeenCalledExactlyOnceWith(SESSION_NOT_READY_TOAST_ID);
    expect(status()?.closest('[aria-hidden="true"]')).toBeNull();
    expect(status()?.textContent).toBe('connecting');
    act(() => useWebSocketStore.setState({ connectionStatus: 'CLOSED' }));
    expect(status()?.textContent).toBe('offline');
    expect(dismiss).toHaveBeenCalledOnce();

    act(() => useWebSocketStore.setState({ connectionStatus: 'OPEN' }));
    advance(799);
    expect(status()?.closest('[aria-hidden="true"]')).toBeNull();
    advance(1);
    expect(status()?.closest('[aria-hidden="true"]')).not.toBeNull();
});

it('offers photo navigation instead of seeking and lets users save and remove the active post', async () => {
    const photo: YouTubeVideo = {
        ...song,
        id: '1234567890123456789',
        url: 'https://www.tiktok.com/@artist/photo/1234567890123456789',
        source: 'tiktok',
        type: 'photo',
        tiktokImageCount: 3,
    };
    setRoom({ playingNow: photo });
    useYouTubeStore.setState({ currentTab: 'controls' });
    await render(h(RemoteShell));
    expect(document.querySelector('[aria-label="playbackProgress"]')).toBeNull();
    const previous = button('tiktokPhotoPrev');
    expect(previous.disabled).toBe(true);
    await click(previous);
    expect(send).not.toHaveBeenCalled();
    await click(button('tiktokPhotoNext'));
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'tiktokNavigatePhoto', videoId: photo.id, index: 1 });

    await click(button('save'));
    expect(useCabinetStore.getState().savedIds.has(photo.id)).toBe(true);
    expect(button('remove').getAttribute('aria-pressed')).toBe('true');
    await click(button('remove'));
    expect(useCabinetStore.getState().savedIds.has(photo.id)).toBe(false);
    expect(button('save').getAttribute('aria-pressed')).toBe('false');

    setRoom({ playingNow: { ...song, isLive: true } });
    expect(findButton('tiktokPhotoNext')).toBeUndefined();
    expect(document.querySelector('[aria-label="playbackProgress"]')).toBeNull();
    setRoom();
    expect(document.querySelector('[aria-label="playbackProgress"]')).not.toBeNull();
});

it('commits a volume keyboard adjustment exactly once and clamps at both ends', async () => {
    await render(h(PlayerControls, { variant: 'panel' }));
    const thumb = document.querySelector<HTMLElement>('[role="slider"][aria-valuemax="100"]');
    if (!thumb) throw new Error('Missing volume slider');

    await press(thumb, 'End');
    expect(useYouTubeStore.getState().volume).toBe(100);
    await press(thumb, 'ArrowRight');
    await press(thumb, 'Home');
    expect(useYouTubeStore.getState().volume).toBe(0);
    await press(thumb, 'ArrowLeft');
    expect(send.mock.calls.flat()).toEqual([
        { type: 'setVolume', volume: 100 },
        { type: 'setVolume', volume: 0 },
    ]);
});

it('dispatches saved-library actions for the selected song and confirms clearing the library', async () => {
    setRoom({ playingNow: null });
    useYouTubeStore.setState({ currentTab: 'cabinet' });
    useCabinetStore.getState().toggle(next);
    await render(h(TooltipProvider, null, h(VideoCabinet)));
    const row = [...document.querySelectorAll<HTMLElement>('[role="button"]')].find(element =>
        element.textContent?.includes(next.title),
    );
    if (!row) throw new Error('Missing saved song');

    for (const action of ['playNowShort', 'addToQueueShort', 'playNextShort']) {
        await press(row, 'Enter');
        await click(button(action));
        expect(findButton(action)).toBeUndefined();
    }
    await click(button('addAll'));
    expect(send.mock.calls.flat()).toEqual([
        { type: 'playNow', video: next },
        { type: 'addVideo', video: next },
        { type: 'addVideoAndMoveToTop', video: next },
        { type: 'addVideos', videos: [next] },
    ]);

    await click(button('clear'));
    await click(button('cancel'));
    expect(useCabinetStore.getState().savedIds.has(next.id)).toBe(true);
    await click(button('clear'));
    await click(button('confirm'));
    expect(useCabinetStore.getState().videos).toEqual([]);
    await click(button('searchCta'));
    expect(useYouTubeStore.getState().currentTab).toBe('search');
});
