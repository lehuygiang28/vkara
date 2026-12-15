// @vitest-environment happy-dom
import { ErrorCode, normalizePersistedRoom } from '@vkara/room';
import { parsePlaybackCommandId } from '@vkara/validators/ws/client-message';
import type { YouTubeVideo } from '@vkara/youtube';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useApplyUrlCommands } from '@/hooks/use-apply-url-commands';
import { getUserDisplayName } from '@/lib/device-label';
import { searchFirstPage, type SearchPageResult } from '@/lib/search-providers';
import { hydrateVideoById } from '@/lib/url-command-hydrate';
import { useAppSettingsStore } from '@/store/appSettingsStore';
import { useCuratedStore } from '@/store/curatedStore';
import { useExperimentsConfigStore } from '@/store/experimentsConfigStore';
import { usePersonalizationStore } from '@/store/personalizationStore';
import { useRoomRejoinSecretStore } from '@/store/roomRejoinSecretStore';
import { useSearchStore } from '@/store/searchStore';
import { useUrlCommandStore } from '@/store/urlCommandStore';
import { useWebSocketStore } from '@/store/websocketStore';
import { useYouTubeStore } from '@/store/youtubeStore';

let params: URLSearchParams;
let pathname: string;
const router = { replace: vi.fn<(href: string) => void>() };
vi.mock('next/navigation', () => ({
    usePathname: () => pathname,
    useSearchParams: () => params,
    useRouter: () => router,
}));
vi.mock(import('@/lib/search-providers'), async (original) => ({
    ...(await original()),
    searchFirstPage: vi.fn(),
}));

const search = vi.mocked(searchFirstPage);
const send = vi.fn<ReturnType<typeof useWebSocketStore.getState>['sendMessage']>();
const room = normalizePersistedRoom({ id: '4821', lastActivity: 1 });
const song: YouTubeVideo = {
    id: 'song',
    title: 'Song',
    url: 'https://www.youtube.com/watch?v=song',
    type: 'video',
    duration: 60,
    duration_formatted: '1:00',
    uploadedAt: '',
    views: 0,
    channels: [],
    thumbnails: [],
};
const page = { items: [song], continuation: null, searchId: null };

let root: Root;
function Probe() {
    useApplyUrlCommands();
    return null;
}

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    pathname = '/en';
    router.replace.mockReset();
    send.mockReset();
    search.mockReset().mockResolvedValue(page);
    root = createRoot(document.createElement('div'));
    useWebSocketStore.setState({
        connectionStatus: 'OPEN',
        connectionEpoch: 2,
        roomSessionEpoch: 1,
        sendMessage: send,
    });
    useYouTubeStore.setState({ room, participantId: 'remote' });
});

afterEach(() => {
    act(() => root.unmount());
    useWebSocketStore.setState(useWebSocketStore.getInitialState());
    useYouTubeStore.setState(useYouTubeStore.getInitialState());
    useUrlCommandStore.setState(useUrlCommandStore.getInitialState());
    useRoomRejoinSecretStore.getState().resetForTests();
    useSearchStore.setState(useSearchStore.getInitialState());
    useAppSettingsStore.setState(useAppSettingsStore.getInitialState());
    useCuratedStore.setState(useCuratedStore.getInitialState());
    useExperimentsConfigStore.setState(useExperimentsConfigStore.getInitialState());
    usePersonalizationStore.setState(usePersonalizationStore.getInitialState());
    localStorage.clear();
    sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it.each(['/en/e2e-recovery', '/en/e2e-recovery/deep'])(
    'leaves the recovery harness URL and app state untouched at %s',
    async (path) => {
        pathname = path;
        params = new URLSearchParams(
            'roomId=4821&name=Guest&password=secret&q=ballad&next=1&once=next1234',
        );
        await act(() => {
            useWebSocketStore.setState({ roomSessionEpoch: 2 });
            root.render(createElement(Probe));
        });
        expect(getUserDisplayName()).toBeNull();
        expect(useRoomRejoinSecretStore.getState().resolvePassword()).toBeUndefined();
        expect(useUrlCommandStore.getState().snapshot).toBeNull();
        expect(search).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
        expect(router.replace).not.toHaveBeenCalled();
    },
);

it('ignores remote preferences on the dedicated TV route without discarding the invite name', async () => {
    pathname = '/en/tv';
    params = new URLSearchParams('name=Guest&provider=tiktok&q=ballad&layoutMode=remote');
    await act(() => root.render(createElement(Probe)));
    expect(getUserDisplayName()).toBe('Guest');
    expect(useAppSettingsStore.getState().videoProvider).toBe('youtube');
    expect(useYouTubeStore.getState().layoutModeSource).not.toBe('url');
    expect(search).not.toHaveBeenCalled();
});

it('applies search and provider preferences and switches from a URL-pinned layout back to auto', async () => {
    useExperimentsConfigStore.setState({ status: 'ready', experimentsEnabled: true });
    params = new URLSearchParams('provider=tiktok&q=ballad&layoutMode=remote');
    await act(() => root.render(createElement(Probe)));
    expect(useAppSettingsStore.getState().videoProvider).toBe('tiktok');
    expect(useSearchStore.getState().searchQuery).toBe('ballad');
    expect(search).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ query: 'ballad', isKaraoke: false }),
    );
    expect(useYouTubeStore.getState()).toMatchObject({
        layoutMode: 'remote',
        layoutModeSource: 'url',
    });

    params = new URLSearchParams('layoutMode=auto');
    await act(() => root.render(createElement(Probe)));
    expect(useYouTubeStore.getState().layoutModeSource).toBe('auto');
    expect(search).toHaveBeenCalledTimes(1);
});

it('waits for the intended room and sends Next before playing a found video, skipping a missing queue item', async () => {
    params = new URLSearchParams(
        'roomId=5732&name=Guest&next=1&queue=missing&play=song&once=combo123',
    );
    await act(() => {
        useWebSocketStore.setState({ roomSessionEpoch: 2 });
        root.render(createElement(Probe));
    });
    expect(send).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();

    await act(() => useYouTubeStore.setState({ room: normalizePersistedRoom({ id: '5732' }) }));
    expect(send.mock.calls.flat()).toEqual([
        { type: 'nextVideo' },
        { type: 'playNow', video: song },
    ]);
    expect(router.replace).toHaveBeenLastCalledWith('/en');
});

it('does not retry a failed queue lookup or replay it when the same session becomes ready again', async () => {
    params = new URLSearchParams('roomId=4821&name=Guest&queue=missing&play=song&once=failed123');
    search.mockRejectedValueOnce(new Error('search provider unavailable'));

    await act(() => {
        useWebSocketStore.setState({ roomSessionEpoch: 2 });
        root.render(createElement(Probe));
    });
    expect(search.mock.calls.map(([request]) => request.query)).toEqual(['missing', 'song']);
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'playNow', video: song });

    act(() => useWebSocketStore.setState({ connectionStatus: 'CLOSED' }));
    await act(() => useWebSocketStore.setState({ connectionStatus: 'OPEN', connectionEpoch: 3, roomSessionEpoch: 3 }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(2);
});

it('sends one sequenced, epoch-scoped replay when a Play Now link selects the active video', async () => {
    params = new URLSearchParams('roomId=4821&name=Guest&play=song&once=replay123');
    await act(() => {
        useYouTubeStore.setState({ room: normalizePersistedRoom({ id: '4821', playingNow: song, playbackEpoch: 8 }) });
        useWebSocketStore.setState({ roomSessionEpoch: 2 });
        root.render(createElement(Probe));
    });
    expect(send).toHaveBeenCalledTimes(1);
    const message = send.mock.calls[0]?.[0];
    expect(message).toMatchObject({ type: 'replay', playbackEpoch: 8 });
    const id = message?.type === 'replay' && message.commandId;
    expect(id ? parsePlaybackCommandId(id) : null).toMatchObject({ prefix: expect.any(String), sequence: expect.any(Number) });
});

it('avoids searching for a blank video ID and forwards the caller abort signal for a valid ID', async () => {
    const { signal } = new AbortController();
    await expect(hydrateVideoById('  ', signal)).resolves.toBeNull();
    expect(search).not.toHaveBeenCalled();
    await expect(hydrateVideoById('  song  ', signal)).resolves.toEqual(song);
    expect(search).toHaveBeenCalledExactlyOnceWith({ query: 'song', isKaraoke: false, signal });
});

it.each([
    {
        reason: 'expired link',
        invalidate: () => vi.setSystemTime(new Date('2026-01-01T00:00:02Z')),
    },
    {
        reason: 'changed participant',
        invalidate: () => useYouTubeStore.setState({ participantId: 'different' }),
    },
    {
        reason: 'closed socket',
        invalidate: () => useWebSocketStore.setState({ connectionStatus: 'CLOSED' }),
    },
    {
        reason: 'switched room',
        invalidate: () =>
            useYouTubeStore.setState({ room: normalizePersistedRoom({ id: '5732' }) }),
    },
])('does not send a hydrated queue item after $reason', async ({ invalidate }) => {
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const expires = Math.floor(Date.now() / 1000) + 1;
    params = new URLSearchParams(`roomId=4821&name=Guest&queue=song&once=stale123&exp=${expires}`);
    const pending = Promise.withResolvers<SearchPageResult>();
    search.mockReturnValueOnce(pending.promise);
    await act(() => {
        useWebSocketStore.setState({ roomSessionEpoch: 2 });
        root.render(createElement(Probe));
    });
    expect(search).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ query: song.id }));
    await act(() => {
        invalidate();
        pending.resolve(page);
    });
    expect(send).not.toHaveBeenCalled();
});

it.each([ErrorCode.ROOM_NOT_FOUND, ErrorCode.ROOM_LOCKED])(
    'strips actions on join failure %s but not on a pong',
    async (code) => {
        params = new URLSearchParams('roomId=4821&name=Guest&next=1&once=retry123');
        await act(() => root.render(createElement(Probe)));
        act(() => useWebSocketStore.setState({ lastMessage: { type: 'pong' } }));
        expect(router.replace).not.toHaveBeenCalled();
        act(() => useWebSocketStore.setState({ lastMessage: { type: 'errorWithCode', code } }));
        expect(router.replace).toHaveBeenCalledExactlyOnceWith('/en?roomId=4821&name=Guest');
        expect(send).not.toHaveBeenCalled();
    },
);

it('scrubs invite secrets before joining, applies search preferences, and queues once across remounts', async () => {
    const invite = 'roomId=4821&name=Remote&joinToken=join1234';
    const actions = 'q=ballad&karaoke=1&tab=queue&queue=song&once=queue123&keep=1';
    params = new URLSearchParams(`${invite}&${actions}`);

    await act(() => root.render(createElement(Probe)));
    expect(router.replace).toHaveBeenCalledExactlyOnceWith(
        `/en?roomId=4821&name=Remote&${actions}`,
    );
    expect(getUserDisplayName()).toBe('Remote');
    expect(useSearchStore.getState()).toMatchObject({ searchQuery: 'ballad', isKaraoke: true });
    expect(useYouTubeStore.getState().currentTab).toBe('queue');
    expect(search).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ query: 'ballad', isKaraoke: true }),
    );
    expect(send).not.toHaveBeenCalled();

    params = new URLSearchParams(`roomId=4821&name=Remote&${actions}`);
    await act(() => root.render(createElement(Probe)));
    expect(useUrlCommandStore.getState().snapshot?.document.joinToken).toBe('join1234');
    expect(search).toHaveBeenCalledTimes(1);

    await act(() => useWebSocketStore.setState({ roomSessionEpoch: 2 }));
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'addVideo', video: song });
    expect(router.replace).toHaveBeenLastCalledWith('/en?keep=1');
    expect(useUrlCommandStore.getState().snapshot?.document.joinToken).toBeUndefined();

    act(() => root.unmount());
    root = createRoot(document.createElement('div'));
    params = new URLSearchParams(`${invite}&${actions}`);
    await act(() => root.render(createElement(Probe)));
    expect(send).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(2);
});

it('does not play a hydrated video after reconnecting, even if the same room is ready again', async () => {
    const pending = Promise.withResolvers<SearchPageResult>();
    search.mockReturnValueOnce(pending.promise);
    params = new URLSearchParams('roomId=4821&name=Remote&play=song&once=play1234');

    act(() => {
        useWebSocketStore.setState({ roomSessionEpoch: 2 });
        root.render(createElement(Probe));
    });
    expect(search).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ query: 'song' }));

    act(() => useWebSocketStore.setState({ connectionEpoch: 3, roomSessionEpoch: 3 }));
    await act(() => pending.resolve(page));
    expect(send).not.toHaveBeenCalled();
});

it('keeps the room ID and display name for a join retry but clears actions on a new join error', () => {
    const rejected = {
        type: 'errorWithCode',
        code: ErrorCode.INCORRECT_PASSWORD,
    } satisfies NonNullable<ReturnType<typeof useWebSocketStore.getState>['lastMessage']>;
    params = new URLSearchParams(
        'roomId=4821&name=Remote&password=secret&next=1&once=next1234&keep=1',
    );
    act(() => {
        useWebSocketStore.setState({ lastMessage: rejected });
        root.render(createElement(Probe));
    });
    expect(router.replace).toHaveBeenCalledExactlyOnceWith(
        '/en?roomId=4821&name=Remote&next=1&once=next1234&keep=1',
    );
    expect(useRoomRejoinSecretStore.getState().resolvePassword()).toBe('secret');

    act(() => useWebSocketStore.setState({ lastMessage: { ...rejected } }));
    expect(router.replace).toHaveBeenLastCalledWith('/en?roomId=4821&name=Remote&keep=1');
    expect(send).not.toHaveBeenCalled();
});
