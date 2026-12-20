import { beforeEach, expect, it, vi } from 'vitest';
import { createTestRoom } from '../../../../../packages/room/tests/fixtures/room';
import { offlineRedis, song } from '../../integration/runtime-fixtures';
import { nextVideoInRoom, playVideoNowInRoom } from '@/modules/room/room-commands';
import { publishToRoom } from '@/modules/room/room-broadcast';
import { checkEmbeddable } from '@/modules/youtube/resolve-embed-playability';
import { mutateRoom, requireRoom, writeRoom } from '@/utils/room-store';

vi.mock('@/redis', async () => ({
    redis: (await import('../../integration/runtime-fixtures')).offlineRedis,
}));
vi.mock('@/modules/room/room-broadcast', () => ({ publishToRoom: vi.fn() }));
vi.mock('@/modules/youtube/resolve-embed-playability', () => ({ checkEmbeddable: vi.fn() }));

const id = '4821';
const initial = () =>
    createTestRoom({
        id,
        playingNow: song('now'),
        playbackEpoch: 4,
        videoQueue: ['first', 'second', 'third'].map(song),
    });

beforeEach(async () => {
    offlineRedis.reset();
    vi.mocked(publishToRoom).mockClear();
    vi.mocked(checkEmbeddable).mockImplementation(async (_, videoId) => videoId !== 'blocked');
    await writeRoom(id, initial());
});

async function duringCheck(edit: () => Promise<unknown>) {
    vi.mocked(checkEmbeddable).mockImplementationOnce(async () => {
        await edit();
        return true;
    });
    await nextVideoInRoom(id);
    return requireRoom(id);
}

it.each([
    { edit: 'remove selection', live: ['second', 'third'], next: 'second', rest: ['third'] },
    {
        edit: 'replace selection with blocked video',
        live: ['blocked', 'second', 'third'],
        next: 'second',
        rest: ['third'],
    },
    { edit: 'remove tail', live: ['first', 'second'], next: 'first', rest: ['second'] },
    { edit: 'clear', live: [], next: null, rest: [] },
    {
        edit: 'reorder and add',
        live: ['third', 'added', 'second', 'first'],
        next: 'third',
        rest: ['added', 'second', 'first'],
    },
    {
        edit: 'reorder tail',
        live: ['first', 'third', 'added', 'second'],
        next: 'first',
        rest: ['third', 'added', 'second'],
    },
    {
        edit: 'append',
        live: ['first', 'second', 'third', 'added'],
        next: 'first',
        rest: ['second', 'third', 'added'],
    },
])('uses live queue after $edit during the embed check', async ({ live, next, rest }) => {
    const room = await duringCheck(() =>
        mutateRoom(id, (current) => {
            current.videoQueue = live.map(song);
        }),
    );
    expect(room.playingNow).toEqual(next ? song(next) : null);
    expect(room.isPlaying).toBe(Boolean(next));
    expect(room.videoQueue).toEqual(rest.map(song));
    expect(room.historyQueue).toEqual([song('now')]);
    expect(room.playbackEpoch).toBe(5);
    expect(publishToRoom).toHaveBeenCalledTimes(1);
});

it('checks a new queue head before letting it preempt autoplay', async () => {
    await writeRoom(id, {
        ...initial(),
        videoQueue: [],
        autoPlayNext: true,
        autoPlayCandidate: { forVideoId: 'now', video: song('related') },
    });
    const room = await duringCheck(() =>
        mutateRoom(id, (current) => {
            current.autoPlayCandidate = null;
            current.videoQueue = ['blocked', 'added'].map(song);
        }),
    );
    expect(room.playingNow).toEqual(song('added'));
    expect(room.videoQueue).toEqual([]);
});

it('preserves a replay in the same epoch without sending another room update', async () => {
    const room = await duringCheck(async () => {
        await playVideoNowInRoom(id, song('now'));
        vi.mocked(publishToRoom).mockClear();
    });
    expect(room).toMatchObject({
        playingNow: song('now'),
        playbackEpoch: 4,
        latestPlaybackCommand: { kind: 'replay', revision: 1 },
        historyQueue: [],
        videoQueue: initial().videoQueue,
    });
    expect(publishToRoom).not.toHaveBeenCalled();
});

it.each(['now', 'other'])(
    'does not write to a replacement legacy room playing %s at the same epoch',
    async (videoId) => {
        const replacement = { ...initial(), playingNow: song(videoId), volume: 25 };
        const room = await duringCheck(() => writeRoom(id, replacement));
        expect(room).toMatchObject(replacement);
        expect(publishToRoom).not.toHaveBeenCalled();
    },
);
