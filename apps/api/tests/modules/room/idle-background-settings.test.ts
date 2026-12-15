import { ErrorCode, RoomError } from '@vkara/room';
import { describe, expect, it } from 'vitest';
import { validateIdleBackgroundSettings } from '@/modules/room/idle-background-settings';

const playlistUrl = 'https://youtube.com/playlist?list=PLRifuE5ieefo';
const videosUrl = 'https://www.youtube.com/watch_videos?video_ids=dQw4w9WgXcQ';

describe('validateIdleBackgroundSettings', () => {
    it('trims the URL, derives a playlist, and accepts booleans and the minimum timeout', () => {
        expect(
            validateIdleBackgroundSettings({
                playlistUrl: `  ${playlistUrl}  `,
                enabled: false,
                defaultMuted: true,
                autoHideMinutes: 1,
            }),
        ).toEqual({
            playlistUrl,
            playlist: { type: 'playlist', listId: 'PLRifuE5ieefo' },
            enabled: false,
            defaultMuted: true,
            autoHideMinutes: 1,
        });
    });

    it('accepts the videos form and the maximum timeout', () => {
        expect(
            validateIdleBackgroundSettings({
                playlistUrl: videosUrl,
                autoHideMinutes: 60,
            }),
        ).toEqual({
            playlistUrl: videosUrl,
            playlist: { type: 'videos', videoIds: ['dQw4w9WgXcQ'] },
            autoHideMinutes: 60,
        });
    });

    it.each(['', '   ', null])('resets both URL and derived source for %j', (value) => {
        const existing = validateIdleBackgroundSettings({ playlistUrl, enabled: true });
        expect(validateIdleBackgroundSettings({ playlistUrl: value }, existing)).toEqual({
            enabled: true,
        });
    });

    it('preserves omitted keys and removes settings when the last overrides are reset', () => {
        const existing = { enabled: true, defaultMuted: false, autoHideMinutes: 12 };
        expect(validateIdleBackgroundSettings({}, existing)).toEqual(existing);
        expect(validateIdleBackgroundSettings({ enabled: null }, existing)).toEqual({
            defaultMuted: false,
            autoHideMinutes: 12,
        });
        expect(
            validateIdleBackgroundSettings(
                {
                    enabled: null,
                    defaultMuted: null,
                    autoHideMinutes: null,
                },
                existing,
            ),
        ).toBeUndefined();
    });

    it.each<[string, unknown]>([
        ['enabled', 'true'],
        ['enabled', 1],
        ['defaultMuted', 'true'],
        ['defaultMuted', 1],
        ['autoHideMinutes', 0],
        ['autoHideMinutes', 61],
        ['autoHideMinutes', 1.5],
        ['autoHideMinutes', '5'],
        ['autoHideMinutes', NaN],
        ['playlistUrl', 123],
        ['playlistUrl', 'not a URL'],
        ['playlistUrl', `${playlistUrl}&padding=${'x'.repeat(500)}`],
        ['playlist', { type: 'playlist', listId: 'PLRifuE5ieefo' }],
        ['unexpected', false],
    ])('throws without returning or changing settings for %s = %j', (key, value) => {
        const existing = Object.freeze({ enabled: true, autoHideMinutes: 12 });
        expect(() =>
            validateIdleBackgroundSettings({ enabled: false, [key]: value }, existing),
        ).toThrow(
            expect.objectContaining({
                code: ErrorCode.INVALID_MESSAGE,
                message: expect.stringContaining(key),
            }),
        );
        expect(existing).toEqual({ enabled: true, autoHideMinutes: 12 });
    });

    it.each([null, undefined, [], 'settings'])('rejects non-object settings: %j', (value) => {
        expect(() => validateIdleBackgroundSettings(value)).toThrow(RoomError);
    });
});
