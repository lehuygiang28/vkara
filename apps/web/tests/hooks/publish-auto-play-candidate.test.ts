// @vitest-environment happy-dom
import { normalizePersistedRoom, type PersistedRoom } from '@vkara/room';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { send, getRelatedVideos, checkEmbeddableStatus } = vi.hoisted(() => ({
    send: vi.fn(),
    getRelatedVideos: vi.fn(),
    checkEmbeddableStatus: vi.fn(),
}));

vi.mock('@/lib/ensure-ws-send', () => ({
    ensureConnectedAndSend: send,
}));

vi.mock('@/services/youtube-api', () => ({
    getRelatedVideos,
    checkEmbeddableStatus,
}));

import {
    publishRelatedCandidate,
    usePublishAutoPlayCandidate,
} from '@/hooks/use-publish-auto-play-candidate';
import { useYouTubeStore } from '@/store/youtubeStore';

const related = {
    id: 'related',
    title: 'Related',
    duration: 60,
    duration_formatted: '1:00',
    type: 'video' as const,
    url: 'https://www.youtube.com/watch?v=related',
    uploadedAt: '',
    views: 0,
    channels: [{ name: 'Channel', verified: false }],
    thumbnails: [{ url: 'https://example.com/related.jpg', width: 120, height: 90 }],
};

describe('publishRelatedCandidate', () => {
    afterEach(() => {
        send.mockReset();
        getRelatedVideos.mockReset();
        checkEmbeddableStatus.mockReset();
    });

    it('never queries related videos with an already canceled request', async () => {
        await publishRelatedCandidate('now', AbortSignal.abort());
        expect(getRelatedVideos).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
    });

    it('discards related results when the song changes before the request returns', async () => {
        const parent = new AbortController();
        getRelatedVideos.mockImplementation(async () => {
            parent.abort();
            return { items: [related] };
        });
        await publishRelatedCandidate('now', parent.signal);
        expect(checkEmbeddableStatus).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
    });

    it('does not check candidates when every related item is ineligible', async () => {
        getRelatedVideos.mockResolvedValue({
            items: [
                { ...related, id: 'now' },
                { ...related, id: 'live', isLive: true },
                { ...related, id: 'tiktok', source: 'tiktok' },
                { ...related, id: 'no-channel', channels: [] },
            ],
        });
        await publishRelatedCandidate('now', new AbortController().signal);
        expect(getRelatedVideos).toHaveBeenCalledTimes(1);
        expect(checkEmbeddableStatus).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
    });

    it('does not publish a candidate explicitly rejected by the embed service', async () => {
        getRelatedVideos.mockResolvedValue({ items: [related] });
        checkEmbeddableStatus.mockResolvedValue([{ videoId: 'related', canEmbed: false }]);
        await publishRelatedCandidate('now', new AbortController().signal);
        expect(checkEmbeddableStatus).toHaveBeenCalledExactlyOnceWith(
            ['related'],
            expect.any(AbortSignal),
        );
        expect(send).not.toHaveBeenCalled();
    });

    it('falls back to the first eligible result if the embed service is unavailable', async () => {
        getRelatedVideos.mockResolvedValue({ items: [related, { ...related, id: 'second' }] });
        checkEmbeddableStatus.mockRejectedValue(new Error('Unavailable'));
        await publishRelatedCandidate('now', new AbortController().signal);
        expect(send).toHaveBeenCalledExactlyOnceWith({
            type: 'setAutoPlayCandidate',
            forVideoId: 'now',
            video: related,
        });
    });

    it('retries a failed related-video request exactly once and never publishes on repeated failure', async () => {
        getRelatedVideos.mockRejectedValue(new Error('Unavailable'));
        await publishRelatedCandidate('now', new AbortController().signal);
        expect(getRelatedVideos).toHaveBeenCalledTimes(2);
        expect(checkEmbeddableStatus).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
    });

    it('retries the embed check after the attempt times out and does not publish the aborted attempt', async () => {
        getRelatedVideos.mockResolvedValue({ items: [related], continuation: null });
        checkEmbeddableStatus
            .mockImplementationOnce((_ids: string[], signal?: AbortSignal) => {
                return new Promise((_resolve, reject) => {
                    signal?.addEventListener('abort', () => {
                        reject(new DOMException('The operation was aborted.', 'AbortError'));
                    });
                });
            })
            .mockResolvedValueOnce([{ videoId: 'related', canEmbed: true }]);

        await publishRelatedCandidate('now', new AbortController().signal, 20);

        expect(checkEmbeddableStatus).toHaveBeenCalledTimes(2);
        expect(checkEmbeddableStatus.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal);
        expect(send).toHaveBeenCalledTimes(1);
        expect(send).toHaveBeenCalledWith({
            type: 'setAutoPlayCandidate',
            video: expect.objectContaining({ id: 'related' }),
            forVideoId: 'now',
        });
    });

    it('does not publish when the caller cancels during the embed check', async () => {
        const parent = new AbortController();
        getRelatedVideos.mockResolvedValue({ items: [related], continuation: null });
        checkEmbeddableStatus.mockImplementation((_ids: string[], signal?: AbortSignal) => {
            return new Promise((_resolve, reject) => {
                parent.abort();
                if (!signal) {
                    return;
                }
                if (signal.aborted) {
                    reject(new DOMException('The operation was aborted.', 'AbortError'));
                    return;
                }
                signal.addEventListener('abort', () => {
                    reject(new DOMException('The operation was aborted.', 'AbortError'));
                });
            });
        });

        await publishRelatedCandidate('now', parent.signal, 5_000);

        expect(send).not.toHaveBeenCalled();
        expect(checkEmbeddableStatus).toHaveBeenCalledTimes(1);
    });

    it('waits for an eligible room and cancels the old lookup when the track changes', async () => {
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        const root = createRoot(document.createElement('div'));
        const first = { ...related, id: 'first' };
        const second = { ...related, id: 'second' };
        const setRoom = (patch: Partial<PersistedRoom>) => {
            const room = normalizePersistedRoom({
                id: '1234',
                playingNow: first,
                autoPlayNext: true,
                ...patch,
            });
            act(() => useYouTubeStore.getState().setRoom(room));
        };
        function Probe() {
            usePublishAutoPlayCandidate();
            return null;
        }

        try {
            act(() => root.render(createElement(Probe)));
            setRoom({ autoPlayNext: false });
            setRoom({ videoQueue: [second] });
            setRoom({ playingNow: null });
            setRoom({ playingNow: { ...first, source: 'tiktok' } });
            setRoom({ playingNow: { ...first, isLive: true } });
            setRoom({ autoPlayCandidate: { forVideoId: first.id, video: related } });
            expect(getRelatedVideos).not.toHaveBeenCalled();

            const delayed = Promise.withResolvers<{ items: (typeof related)[] }>();
            getRelatedVideos
                .mockReturnValueOnce(delayed.promise)
                .mockResolvedValueOnce({ items: [related] });
            checkEmbeddableStatus.mockResolvedValueOnce([{ videoId: related.id, canEmbed: true }]);
            setRoom({});
            expect(getRelatedVideos).toHaveBeenCalledExactlyOnceWith(
                first.id,
                null,
                expect.any(AbortSignal),
            );
            const oldSignal = getRelatedVideos.mock.calls[0]?.[2];
            setRoom({ playingNow: second });
            expect(oldSignal.aborted).toBe(true);
            await act(async () => delayed.resolve({ items: [related] }));
            expect(checkEmbeddableStatus).toHaveBeenCalledOnce();
            expect(send).toHaveBeenCalledExactlyOnceWith({
                type: 'setAutoPlayCandidate',
                forVideoId: second.id,
                video: related,
            });
        } finally {
            act(() => root.unmount());
            useYouTubeStore.setState(useYouTubeStore.getInitialState());
            localStorage.clear();
            vi.unstubAllGlobals();
        }
    });
});
