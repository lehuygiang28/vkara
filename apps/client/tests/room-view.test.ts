import { describe, expect, it } from 'vitest';

import { samePlayingVideo, sameRoomView, type RoomViewSlice } from '../src/store/room-view';

function room(patch: Partial<RoomViewSlice> = {}): RoomViewSlice {
    return {
        id: '1234',
        isPlaying: true,
        playingNow: { id: 'aaaaaaaaaaa', title: 'Song' },
        videoQueue: [{ id: 'bbbbbbbbbbb' }],
        historyQueue: [],
        locked: false,
        hostDeviceId: 'host',
        autoPlayNext: false,
        autoPlayCandidate: null,
        volume: 100,
        showQRInPlayer: true,
        captionsEnabled: false,
        captionsLanguage: 'vi',
        captionTracksVideoId: null,
        captionTracks: [],
        tiktokPhotoIndex: 0,
        tiktokPhotoMaxIndex: 0,
        hasPassword: false,
        participants: { host: { role: 'host', displayName: 'Host' } },
        ...patch,
    };
}

describe('sameRoomView', () => {
    it('treats a playback clock tick as the same view', () => {
        const before = room({ currentTime: 10, lastActivity: 1, volume: 80 });
        const after = {
            ...before,
            currentTime: 42,
            lastActivity: 99,
            volume: 20,
            videoQueue: [{ id: 'bbbbbbbbbbb' }],
            participants: { host: { role: 'host', displayName: 'Host' } },
            playingNow: {
                id: 'aaaaaaaaaaa',
                title: 'Song',
                views: 12,
                channels: [{ name: 'Band', verified: true }],
                thumbnails: [
                    { url: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg', width: 480 },
                ],
            },
        };
        const beforeWithArt = {
            ...before,
            playingNow: {
                id: 'aaaaaaaaaaa',
                title: 'Song',
                views: 12,
                channels: [{ name: 'Band', verified: true }],
                thumbnails: [
                    { url: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg', width: 480 },
                ],
            },
        };
        expect(sameRoomView(beforeWithArt, after)).toBe(true);
        expect(samePlayingVideo(beforeWithArt.playingNow, { ...after.playingNow })).toBe(true);
        expect(samePlayingVideo(beforeWithArt.playingNow, { ...after.playingNow, views: 13 })).toBe(
            false,
        );
    });

    it('notices a queue change, a pause, and a new track', () => {
        const before = room();
        expect(sameRoomView(before, room({ videoQueue: [] }))).toBe(false);
        expect(sameRoomView(before, room({ isPlaying: false }))).toBe(false);
        expect(
            sameRoomView(
                before,
                room({
                    participants: {
                        host: { role: 'host', displayName: 'Host', connectionIds: ['online'] },
                    },
                }),
            ),
        ).toBe(false);
        expect(
            sameRoomView(before, room({ playingNow: { id: 'ccccccccccc', title: 'Next' } })),
        ).toBe(false);
        expect(samePlayingVideo(before.playingNow, { id: 'ccccccccccc', title: 'Next' })).toBe(
            false,
        );
        expect(
            sameRoomView(
                before,
                room({ autoPlayCandidate: { forVideoId: 'aaaaaaaaaaa', video: { id: 'next' } } }),
            ),
        ).toBe(false);
    });
});
