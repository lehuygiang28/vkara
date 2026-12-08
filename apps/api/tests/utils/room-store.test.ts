import type { YouTubeVideo } from '@vkara/youtube';
import { createTestRoom } from '../../../../packages/room/tests/fixtures/room';
import { describe, expect, it, vi } from 'vitest';

import { isVideoAlreadyInRoom, scanRedisKeys } from '@/utils/room-store';
import { redis } from '@/redis';

function video(id: string): YouTubeVideo {
    return {
        id,
        title: id,
        duration: 0,
        duration_formatted: '0:00',
        type: 'video',
        url: `https://www.youtube.com/watch?v=${id}`,
        uploadedAt: '',
        views: 0,
        channels: [{ name: 'Ch', verified: false }],
        thumbnails: [{ url: 'https://example.com/t.jpg', width: 120, height: 90 }],
    };
}

function room(overrides: Parameters<typeof createTestRoom>[0] = {}) {
    return createTestRoom({ id: '1234', ...overrides });
}

describe('isVideoAlreadyInRoom', () => {
    it('returns true when id is in queue or now playing', () => {
        expect(isVideoAlreadyInRoom(room({ videoQueue: [video('a')] }), 'a')).toBe(true);
        expect(isVideoAlreadyInRoom(room({ playingNow: video('b') }), 'b')).toBe(true);
    });

    it('returns false when id is absent', () => {
        expect(isVideoAlreadyInRoom(room({ videoQueue: [video('a')] }), 'b')).toBe(false);
        expect(isVideoAlreadyInRoom(room(), 'x')).toBe(false);
    });
});

it('collects Redis scan results through intermediate empty batches until the cursor closes', async () => {
    const scan = vi.mocked(redis.scan);
    scan.mockResolvedValueOnce(['12', ['room:1234']])
        .mockResolvedValueOnce(['19', []])
        .mockResolvedValueOnce(['0', ['room:2345']]);
    expect(await scanRedisKeys('room:*')).toEqual(['room:1234', 'room:2345']);
    expect(scan.mock.calls).toEqual(
        ['0', '12', '19'].map((cursor) => [cursor, 'MATCH', 'room:*', 'COUNT', 100]),
    );
});
