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
        const before = room();
        const after = room({
            videoQueue: [{ id: 'bbbbbbbbbbb' }],
            participants: { host: { role: 'host', displayName: 'Host' } },
        });
        expect(sameRoomView(before, after)).toBe(true);
        expect(samePlayingVideo(before.playingNow, { ...before.playingNow!, title: 'Song' })).toBe(
            true,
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
