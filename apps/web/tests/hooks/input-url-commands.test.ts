// @vitest-environment happy-dom
import { ErrorCode, normalizePersistedRoom } from '@vkara/room';
import type { YouTubeVideo } from '@vkara/youtube';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useApplyUrlCommands } from '@/hooks/use-apply-url-commands';
import { getUserDisplayName } from '@/lib/device-label';
import { searchFirstPage, type SearchPageResult } from '@/lib/search-providers';
import { useCuratedStore } from '@/store/curatedStore';
import { usePersonalizationStore } from '@/store/personalizationStore';
import { useRoomRejoinSecretStore } from '@/store/roomRejoinSecretStore';
import { useSearchStore } from '@/store/searchStore';
import { useUrlCommandStore } from '@/store/urlCommandStore';
import { useWebSocketStore } from '@/store/websocketStore';
import { useYouTubeStore } from '@/store/youtubeStore';

let params: URLSearchParams;
const router = { replace: vi.fn<(href: string) => void>() };
vi.mock('next/navigation', () => ({
    usePathname: () => '/en',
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
    useCuratedStore.setState(useCuratedStore.getInitialState());
    usePersonalizationStore.setState(usePersonalizationStore.getInitialState());
    localStorage.clear();
    sessionStorage.clear();
    vi.unstubAllGlobals();
});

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
