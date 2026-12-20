import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createTestRoom } from '../../../../../packages/room/tests/fixtures/room';
import type { YouTubeVideo } from '@vkara/youtube';
import type { StoredRoom } from '@/modules/room/guest-resume';

const { roomState, publishToRoom } = vi.hoisted(() => ({
    roomState: {
        current: { id: '4821', playingNow: null, videoQueue: [] } as unknown as StoredRoom,
    },
    publishToRoom: vi.fn(),
}));

vi.mock('@/utils/room-store', () => ({
    isVideoAlreadyInRoom: (
        room: { playingNow?: { id: string } | null; videoQueue: { id: string }[] },
        id: string,
    ) => room.playingNow?.id === id || room.videoQueue.some((v) => v.id === id),
    mutateRoom: vi.fn(
        async (_roomId: string, mutator: (room: typeof roomState.current) => void | false) => {
            if (mutator(roomState.current) !== false) {
                roomState.current.lastActivity = Date.now();
            }
            return roomState.current;
        },
    ),
    requireRoom: vi.fn(async () => roomState.current),
}));

vi.mock('@/modules/youtube/resolve-embed-playability', () => ({
    checkEmbeddable: vi.fn(async () => true),
    filterYouTubeVideosByEmbeddability: vi.fn(async (_redis: unknown, videos: unknown[]) => videos),
}));

vi.mock('@/modules/room/room-broadcast', () => ({
    publishToRoom,
}));

vi.mock('@/redis', () => ({ redis: {} }));

import { ErrorCode } from '@vkara/room';
import { mutateRoom, requireRoom } from '@/utils/room-store';

import {
    addVideoToRoom,
    addVideosToRoom,
    nextVideoInRoom,
    playVideoNowInRoom,
    setAutoPlayCandidateInRoom,
} from '@/modules/room/room-commands';
import {
    checkEmbeddable,
    filterYouTubeVideosByEmbeddability,
} from '@/modules/youtube/resolve-embed-playability';

function video(id: string): YouTubeVideo {
    return {
        id,
        title: id,
        duration: 180,
        duration_formatted: '3:00',
        type: 'video',
        url: `https://www.youtube.com/watch?v=${id}`,
        uploadedAt: '',
        views: 0,
        channels: [{ name: 'Channel', verified: false }],
        thumbnails: [{ url: `https://example.com/${id}.jpg`, width: 120, height: 90 }],
    };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

describe('addVideoToRoom', () => {
    beforeEach(() => {
        roomState.current = createTestRoom({ id: '4821' });
        publishToRoom.mockClear();
    });

    it('starts playback when the queue is empty and publishes roomUpdate', async () => {
        const song = video('abc');
        await addVideoToRoom('4821', song);
        expect(roomState.current.playingNow?.id).toBe('abc');
        expect(publishToRoom).toHaveBeenCalledWith(
            '4821',
            expect.objectContaining({ type: 'roomUpdate' }),
        );
    });

    it.each([
        ['', ErrorCode.INVALID_MESSAGE],
        ['queued', ErrorCode.ALREADY_IN_QUEUE],
        ['blocked', ErrorCode.VIDEO_NOT_EMBEDDABLE],
    ])('rejects video "%s" without changing the room', async (id, code) => {
        roomState.current.playingNow = video('now');
        roomState.current.videoQueue = [video('queued')];
        if (id === 'blocked') vi.mocked(checkEmbeddable).mockResolvedValueOnce(false);
        const before = structuredClone(roomState.current);

        await expect(addVideoToRoom('4821', video(id))).rejects.toMatchObject({ code });
        expect(roomState.current).toEqual(before);
        expect(publishToRoom).not.toHaveBeenCalled();
    });

    it('appends when something is already playing', async () => {
        roomState.current.playingNow = video('now');
        await addVideoToRoom('4821', video('next'));
        expect(roomState.current.videoQueue.map((item) => item.id)).toEqual(['next']);
    });

    it('maps a storage outage to a room error without publishing uncommitted state', async () => {
        const failure = new Error('room store offline');
        vi.mocked(mutateRoom).mockRejectedValueOnce(failure);
        await expect(addVideoToRoom('4821', video('song'))).rejects.toMatchObject({
            code: ErrorCode.INTERNAL_ERROR,
            message: 'Failed to add video',
        });
        expect(roomState.current.playingNow).toBeNull();
        expect(publishToRoom).not.toHaveBeenCalled();
    });
});

describe('playVideoNowInRoom', () => {
    beforeEach(() => {
        roomState.current = createTestRoom({ id: '4821' });
        publishToRoom.mockClear();
    });

    it('keeps the current song when the requested replacement cannot embed', async () => {
        roomState.current.playingNow = video('now');
        vi.mocked(checkEmbeddable).mockResolvedValueOnce(false);
        await expect(playVideoNowInRoom('4821', video('blocked'))).rejects.toMatchObject({
            code: ErrorCode.VIDEO_NOT_EMBEDDABLE,
        });
        expect(roomState.current.playingNow?.id).toBe('now');
        expect(publishToRoom).not.toHaveBeenCalled();
    });

    it('restarts a paused song without consuming the queue or archiving it', async () => {
        roomState.current.playingNow = video('now');
        roomState.current.currentTime = 74;
        roomState.current.isPlaying = false;
        roomState.current.videoQueue = [video('later')];

        const room = await playVideoNowInRoom('4821', video('now'));

        expect(room).toMatchObject({
            playingNow: { id: 'now' },
            isPlaying: true,
            currentTime: 0,
            historyQueue: [],
            videoQueue: [video('later')],
        });
        expect(publishToRoom).toHaveBeenCalledWith('4821', { type: 'replay', command: expect.objectContaining({ kind: 'replay', currentTime: 0, videoId: 'now' }) });
    });

    it('moves the selected song out of queue and history and archives the old song once', async () => {
        roomState.current.playingNow = video('now');
        roomState.current.historyQueue = ['older', 'jump', 'now'].map(video);
        roomState.current.videoQueue = ['first', 'jump', 'last'].map(video);

        const room = await playVideoNowInRoom('4821', video('jump'));

        expect(room.playingNow?.id).toBe('jump');
        expect(room.historyQueue.map((v) => v.id)).toEqual(['now', 'older']);
        expect(room.videoQueue.map((v) => v.id)).toEqual(['first', 'last']);
        expect(publishToRoom).not.toHaveBeenCalledWith('4821', expect.objectContaining({ type: 'replay' }));
    });

    it('starts the requested video and publishes roomUpdate', async () => {
        roomState.current.playingNow = video('now');
        await playVideoNowInRoom('4821', video('jump'));
        expect(roomState.current.playingNow?.id).toBe('jump');
        expect(publishToRoom).toHaveBeenCalledWith(
            '4821',
            expect.objectContaining({ type: 'roomUpdate' }),
        );
    });
});

describe('nextVideoInRoom', () => {
    it('returns the idle room without publishing a playback change', async () => {
        roomState.current = createTestRoom({ id: '4821' });
        publishToRoom.mockClear();
        await expect(nextVideoInRoom('4821')).resolves.toEqual(roomState.current);
        expect(publishToRoom).not.toHaveBeenCalled();
    });

    it('returns null if the room disappeared before the final read', async () => {
        roomState.current = createTestRoom({ id: '4821' });
        vi.mocked(requireRoom).mockRejectedValueOnce(new Error('room disappeared'));
        await expect(nextVideoInRoom('4821')).resolves.toBeNull();
    });
    beforeEach(() => {
        roomState.current = createTestRoom({ id: '4821' });
        publishToRoom.mockClear();
    });

    it('overlapping skips consume one song and notify listeners once', async () => {
        roomState.current.playingNow = video('now');
        roomState.current.videoQueue = ['first', 'second'].map(video);

        const results = await Promise.all([nextVideoInRoom('4821'), nextVideoInRoom('4821')]);

        for (const room of results) {
            expect(room).toMatchObject({
                playingNow: { id: 'first' },
                videoQueue: [video('second')],
                historyQueue: [video('now')],
            });
        }
        expect(publishToRoom).toHaveBeenCalledTimes(1);
    });

    it('can advance past a failed song without adding it to history', async () => {
        roomState.current.playingNow = video('failed');
        roomState.current.historyQueue = [video('older')];
        roomState.current.videoQueue = [video('next')];

        const room = await nextVideoInRoom('4821', { archiveCurrent: false });

        expect(room?.playingNow?.id).toBe('next');
        expect(room?.historyQueue).toEqual([video('older')]);
    });

    it('plays the autoplay candidate when the queue is empty and clears it', async () => {
        roomState.current.playingNow = video('now');
        roomState.current.autoPlayNext = true;
        roomState.current.autoPlayCandidate = { video: video('related'), forVideoId: 'now' };

        await nextVideoInRoom('4821');

        expect(roomState.current.playingNow?.id).toBe('related');
        expect(roomState.current.isPlaying).toBe(true);
        expect(roomState.current.historyQueue.map((item) => item.id)).toEqual(['now']);
        expect(roomState.current.videoQueue).toEqual([]);
        expect(roomState.current.autoPlayCandidate).toBeNull();
    });

    it('does not promote a candidate that cannot be embedded', async () => {
        roomState.current.playingNow = video('now');
        roomState.current.autoPlayNext = true;
        roomState.current.autoPlayCandidate = { video: video('related'), forVideoId: 'now' };
        vi.mocked(checkEmbeddable).mockResolvedValueOnce(false);

        await nextVideoInRoom('4821');

        expect(roomState.current.playingNow).toBeNull();
        expect(roomState.current.autoPlayCandidate).toBeNull();
    });

    it.each([
        ['the same song in a new epoch', 'now'],
        ['a different song in a new epoch', 'jumped'],
        ['idle in a new epoch', null],
    ])('leaves %s unchanged when an old advance finishes', async (_label, playingId) => {
        roomState.current.guestSession = { instanceId: 'same-room', tvBootstrapAvailable: false, seats: {} };
        roomState.current.playingNow = video('now');
        roomState.current.playbackEpoch = 4;
        roomState.current.videoQueue = [video('next')];
        const checkingQueue = deferred<void>();
        const embeddable = deferred<boolean>();
        vi.mocked(checkEmbeddable).mockImplementationOnce(() => {
            checkingQueue.resolve();
            return embeddable.promise;
        });

        const pendingAdvance = nextVideoInRoom('4821');
        await checkingQueue.promise;
        roomState.current = {
            ...roomState.current,
            playbackEpoch: 5,
            playingNow: playingId === null ? null : video(playingId),
            isPlaying: playingId !== null,
            currentTime: playingId === null ? 0 : 17,
            videoQueue: playingId === null ? [] : [video('next')],
            historyQueue: [video('older')],
        };
        const winningRoom = structuredClone(roomState.current);
        embeddable.resolve(true);

        await expect(pendingAdvance).resolves.toEqual(winningRoom);
        expect(roomState.current).toEqual(winningRoom);
        expect(publishToRoom).not.toHaveBeenCalled();
    });

    it('leaves a same-code replacement room at the same epoch unchanged', async () => {
        roomState.current = {
            ...createTestRoom({
                id: '4821',
                playbackEpoch: 4,
                playingNow: video('now'),
                videoQueue: [video('next')],
            }),
            guestSession: { instanceId: 'original', tvBootstrapAvailable: false, seats: {} },
        };
        const checkingQueue = deferred<void>();
        const embeddable = deferred<boolean>();
        vi.mocked(checkEmbeddable).mockImplementationOnce(() => {
            checkingQueue.resolve();
            return embeddable.promise;
        });

        const pendingAdvance = nextVideoInRoom('4821');
        await checkingQueue.promise;
        roomState.current = {
            ...roomState.current,
            guestSession: { instanceId: 'replacement', tvBootstrapAvailable: false, seats: {} },
        };
        const replacement = structuredClone(roomState.current);
        embeddable.resolve(true);

        await expect(pendingAdvance).resolves.toEqual(replacement);
        expect(roomState.current).toEqual(replacement);
        expect(publishToRoom).not.toHaveBeenCalled();
    });

    it('still advances when the autoplay embed check throws', async () => {
        roomState.current.playingNow = video('now');
        roomState.current.autoPlayNext = true;
        roomState.current.autoPlayCandidate = { video: video('related'), forVideoId: 'now' };
        vi.mocked(checkEmbeddable).mockRejectedValueOnce(new Error('youtube down'));

        await nextVideoInRoom('4821');

        expect(roomState.current.playingNow).toBeNull();
        expect(roomState.current.isPlaying).toBe(false);
        expect(publishToRoom).toHaveBeenCalledWith(
            '4821',
            expect.objectContaining({ type: 'roomUpdate' }),
        );
    });

    it('plays a song that was queued while the autoplay embed check was in flight', async () => {
        roomState.current.playingNow = video('now');
        roomState.current.autoPlayNext = true;
        roomState.current.autoPlayCandidate = { video: video('related'), forVideoId: 'now' };
        vi.mocked(checkEmbeddable).mockImplementationOnce(async () => {
            roomState.current.videoQueue = [video('queued')];
            return true;
        });

        await nextVideoInRoom('4821');

        expect(roomState.current.playingNow?.id).toBe('queued');
        expect(roomState.current.videoQueue).toEqual([]);
        expect(roomState.current.historyQueue.map((item) => item.id)).toEqual(['now']);
        expect(roomState.current.autoPlayCandidate).toBeNull();
    });

    it('plays a retained song past the embed skip cap before one added during the check', async () => {
        const blocked = Array.from({ length: 25 }, (_, index) => video(`blocked-${index}`));
        roomState.current.playingNow = video('now');
        roomState.current.autoPlayNext = true;
        roomState.current.autoPlayCandidate = { video: video('related'), forVideoId: 'now' };
        roomState.current.videoQueue = [...blocked, video('retained')];
        vi.mocked(checkEmbeddable).mockImplementation(async (_redis, id: string) => {
            if (
                id === 'blocked-0' &&
                !roomState.current.videoQueue.some((item) => item.id === 'added')
            ) {
                roomState.current.videoQueue = [...roomState.current.videoQueue, video('added')];
            }
            return id === 'retained';
        });

        await nextVideoInRoom('4821');

        expect(roomState.current.playingNow?.id).toBe('retained');
        expect(roomState.current.videoQueue.map((item) => item.id)).toEqual(['added']);
        vi.mocked(checkEmbeddable).mockImplementation(async () => true);
    });
});

describe('setAutoPlayCandidateInRoom', () => {
    beforeEach(() => {
        roomState.current = createTestRoom({
            id: '4821',
            autoPlayNext: true,
            playingNow: video('now'),
        });
        publishToRoom.mockClear();
        vi.mocked(checkEmbeddable).mockResolvedValue(true);
    });

    it('ignores a late suggestion for the previous song without replacing the current candidate', async () => {
        const candidate = { forVideoId: 'now', video: video('keep') };
        roomState.current.autoPlayCandidate = candidate;

        expect(await setAutoPlayCandidateInRoom('4821', video('late'), 'old')).toBeNull();
        expect(roomState.current.autoPlayCandidate).toEqual(candidate);
        expect(publishToRoom).not.toHaveBeenCalled();
    });

    it('stores an embeddable related video', async () => {
        const stored = await setAutoPlayCandidateInRoom('4821', video('related'), 'now');

        expect(stored?.autoPlayCandidate?.video.id).toBe('related');
        expect(publishToRoom).toHaveBeenCalledWith(
            '4821',
            expect.objectContaining({ type: 'roomUpdate' }),
        );
    });

    it('does not store a video that cannot be embedded', async () => {
        vi.mocked(checkEmbeddable).mockResolvedValueOnce(false);

        const stored = await setAutoPlayCandidateInRoom('4821', video('blocked'), 'now');

        expect(stored).toBeNull();
        expect(roomState.current.autoPlayCandidate).toBeNull();
        expect(publishToRoom).not.toHaveBeenCalled();
    });
});

describe('addVideosToRoom', () => {
    it('rejects an empty batch without contacting the video provider', async () => {
        vi.mocked(filterYouTubeVideosByEmbeddability).mockClear();
        await expect(addVideosToRoom('4821', [])).rejects.toMatchObject({
            code: ErrorCode.INVALID_MESSAGE,
        });
        expect(filterYouTubeVideosByEmbeddability).not.toHaveBeenCalled();
    });
    beforeEach(() => {
        roomState.current = createTestRoom({ id: '4821' });
        publishToRoom.mockClear();
        vi.mocked(filterYouTubeVideosByEmbeddability).mockImplementation(
            async (_redis, videos) => videos,
        );
    });

    it('starts the first song and queues the rest when the room is empty', async () => {
        await addVideosToRoom('4821', [video('a'), video('b')]);
        expect(roomState.current.playingNow?.id).toBe('a');
        expect(roomState.current.videoQueue.map((item) => item.id)).toEqual(['b']);
    });

    it('appends songs and skips the one already playing', async () => {
        roomState.current.playingNow = video('now');
        await addVideosToRoom('4821', [video('now'), video('next')]);
        expect(roomState.current.playingNow?.id).toBe('now');
        expect(roomState.current.videoQueue.map((item) => item.id)).toEqual(['next']);
    });

    it('rejects when every video fails the embed check', async () => {
        vi.mocked(filterYouTubeVideosByEmbeddability).mockResolvedValueOnce([]);
        await expect(addVideosToRoom('4821', [video('a')])).rejects.toMatchObject({
            code: ErrorCode.VIDEO_NOT_FOUND,
        });
    });

    it('rejects when every song is already in the room', async () => {
        roomState.current.playingNow = video('a');
        roomState.current.videoQueue = [video('b')];
        await expect(addVideosToRoom('4821', [video('a'), video('b')])).rejects.toMatchObject({
            code: ErrorCode.ALREADY_IN_QUEUE,
        });
    });
});
