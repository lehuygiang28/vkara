import { describe, expect, it } from 'vitest';

import { wsClientMessageSchema } from '@vkara/validators/ws/client-message';

const base = { id: 'client-msg-1', timestamp: 1_700_000_000_000 };

function validVideo() {
    return {
        id: 'dQw4w9WgXcQ',
        duration: 180,
        duration_formatted: '3:00',
        title: 'Test Song',
        type: 'video',
        uploadedAt: '1 day ago',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        views: 1000,
        channels: [{ name: 'Artist', verified: false }],
        thumbnails: [{ url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/default.jpg' }],
    };
}

function check(payload: unknown): boolean {
    return wsClientMessageSchema.safeParse(payload).success;
}

describe('wsClientMessageSchema', () => {
    it('requires canonical safe-integer command sequences and a playback epoch', () => {
        const prefix = '239b7e2a-df16-4f43-9b3f-28c1cd30c97f';
        const seek = { ...base, type: 'seek', playbackEpoch: 1, time: 5 };
        for (const suffix of ['0', '-1', '01', '1.1', '1e2', '9007199254740992', '1\n']) {
            expect(check({ ...seek, commandId: `${prefix}:${suffix}` })).toBe(false);
        }
        expect(check({ ...seek, commandId: `${prefix}:${Number.MAX_SAFE_INTEGER}` })).toBe(true);
        expect(check({ ...seek, commandId: 'opaque' })).toBe(false);
        expect(check({ ...seek, commandId: `${prefix}:1`, playbackEpoch: undefined })).toBe(false);
        expect(check(seek)).toBe(false);
        expect(check({ ...base, type: 'replay', playbackEpoch: 1 })).toBe(true);
        expect(check({ ...base, id: '', type: 'replay', playbackEpoch: 1 })).toBe(false);
    });

    it('accepts minimal valid control messages', () => {
        expect(check({ ...base, type: 'ping' })).toBe(true);
        expect(check({ ...base, type: 'nextVideo' })).toBe(true);
        expect(check({ ...base, type: 'mintJoinToken' })).toBe(true);
        expect(
            check({
                ...base,
                type: 'joinRoom',
                roomId: '1234',
                isAgent: true,
            }),
        ).toBe(true);
    });

    it('rejects missing base fields', () => {
        expect(check({ type: 'ping' })).toBe(false);
        expect(check({ ...base, type: 'ping', id: 1 })).toBe(false);
        expect(check({ ...base, type: 'ping', timestamp: 'now' })).toBe(false);
    });

    it('rejects unknown message types', () => {
        expect(check({ ...base, type: 'hackRoom' })).toBe(false);
        expect(check({ ...base, type: '' })).toBe(false);
    });

    it('rejects joinRoom without roomId', () => {
        expect(check({ ...base, type: 'joinRoom' })).toBe(false);
        expect(check({ ...base, type: 'joinRoom', roomId: 1234 })).toBe(false);
    });

    it('rejects addVideo with invalid video shape', () => {
        expect(
            check({
                ...base,
                type: 'addVideo',
                video: { id: 'dQw4w9WgXcQ' },
            }),
        ).toBe(false);

        expect(
            check({
                ...base,
                type: 'addVideo',
                video: {
                    ...validVideo(),
                    channels: [],
                },
            }),
        ).toBe(false);

        expect(
            check({
                ...base,
                type: 'addVideo',
                video: {
                    ...validVideo(),
                    title: 123 as never,
                },
            }),
        ).toBe(false);

        expect(
            check({
                ...base,
                type: 'addVideo',
                video: {
                    ...validVideo(),
                    duration: 'long' as never,
                },
            }),
        ).toBe(false);
    });

    it('rejects playback messages with wrong field types', () => {
        expect(
            check({
                ...base,
                type: 'setVolume',
                volume: 'loud',
            }),
        ).toBe(false);
        expect(
            check({
                ...base,
                type: 'seek',
                time: '12',
            }),
        ).toBe(false);
        expect(
            check({
                ...base,
                type: 'setShowQRInPlayer',
                show: 1,
            }),
        ).toBe(false);
    });

    it('rejects syncCaptionTracks without tracks array', () => {
        expect(
            check({
                ...base,
                type: 'syncCaptionTracks',
                videoId: 'dQw4w9WgXcQ',
                tracks: 'bad',
            }),
        ).toBe(false);
    });

    it('accepts TikTok photo navigation messages', () => {
        expect(
            check({
                ...base,
                type: 'tiktokNavigatePhoto',
                index: 2,
                videoId: '7123456789012345678',
            }),
        ).toBe(true);
        expect(
            check({
                ...base,
                type: 'syncTikTokPhotoIndex',
                observation: { playbackEpoch: 1, revision: 2 },
                index: 1,
                maxIndex: 3,
                videoId: '7123456789012345678',
            }),
        ).toBe(true);
    });

    it('accepts setAutoPlayNext with a boolean only', () => {
        expect(check({ ...base, type: 'setAutoPlayNext', enabled: true })).toBe(true);
        expect(check({ ...base, type: 'setAutoPlayNext', enabled: 'yes' })).toBe(false);
        expect(check({ ...base, type: 'setAutoPlayNext' })).toBe(false);
    });

    it('accepts setAutoPlayCandidate with a valid video and forVideoId', () => {
        expect(
            check({
                ...base,
                type: 'setAutoPlayCandidate',
                video: validVideo(),
                forVideoId: 'abc123',
            }),
        ).toBe(true);
        expect(
            check({
                ...base,
                type: 'setAutoPlayCandidate',
                video: validVideo(),
            }),
        ).toBe(false);
        expect(
            check({
                ...base,
                type: 'setAutoPlayCandidate',
                video: { id: 'dQw4w9WgXcQ' },
                forVideoId: 'abc123',
            }),
        ).toBe(false);
    });

    it('accepts well-formed addVideo payload', () => {
        expect(
            check({
                ...base,
                type: 'addVideo',
                video: validVideo(),
            }),
        ).toBe(true);
    });

    it('accepts addVideos with one to 200 videos and rejects an empty list', () => {
        expect(
            check({
                ...base,
                type: 'addVideos',
                videos: [validVideo()],
            }),
        ).toBe(true);
        expect(check({ ...base, type: 'addVideos', videos: [] })).toBe(false);
    });

    it('accepts room protection messages and optional device identity fields', () => {
        expect(check({ ...base, type: 'lockRoom' })).toBe(true);
        expect(check({ ...base, type: 'unlockRoom' })).toBe(true);
        expect(check({ ...base, type: 'claimHost' })).toBe(true);
        expect(
            check({
                ...base,
                type: 'kickParticipant',
                targetDeviceId: 'device-uuid',
            }),
        ).toBe(true);
        expect(
            check({
                ...base,
                type: 'promoteParticipant',
                targetDeviceId: 'device-uuid',
            }),
        ).toBe(true);
        expect(
            check({
                ...base,
                type: 'demoteParticipant',
                targetDeviceId: 'device-uuid',
            }),
        ).toBe(true);
        expect(check({ ...base, type: 'kickParticipant' })).toBe(false);
        expect(
            check({
                ...base,
                type: 'promoteParticipant',
                targetDeviceId: '',
            }),
        ).toBe(false);
        expect(
            check({
                ...base,
                type: 'setDisplayName',
                displayName: 'Remote #1',
            }),
        ).toBe(true);
        expect(
            check({
                ...base,
                type: 'joinRoom',
                roomId: '1234',
                deviceId: 'device-uuid',
                isTvClient: false,
            }),
        ).toBe(true);
        expect(
            check({
                ...base,
                type: 'createRoom',
                deviceId: 'device-uuid',
                isTvClient: true,
            }),
        ).toBe(true);
        expect(
            check({
                ...base,
                type: 'reJoinRoom',
                roomId: '1234',
                deviceId: 'device-uuid',
                isTvClient: true,
            }),
        ).toBe(true);
        expect(
            check({
                ...base,
                type: 'setDisplayName',
                displayName: 'x'.repeat(41),
            }),
        ).toBe(false);
    });
});
