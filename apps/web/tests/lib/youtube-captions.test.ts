import { pickCaptionTrack, type CaptionTrack } from '@vkara/youtube';
import { describe, expect, it, vi } from 'vitest';

import {
    applyYoutubeCaptions,
    isCaptionsCapablePlayer,
    listYoutubeCaptionTracks,
    normalizeYoutubeCaptionTrack,
} from '@/lib/youtube-captions';

const SAMPLE_TRACKS: CaptionTrack[] = [
    { languageCode: 'en', displayName: 'English' },
    { languageCode: 'vi', displayName: 'Vietnamese' },
];

describe('normalizeYoutubeCaptionTrack', () => {
    it('maps iframe tracklist entries', () => {
        expect(
            normalizeYoutubeCaptionTrack({
                languageCode: 'vi',
                displayName: 'Tiếng Việt',
                kind: 'asr',
            }),
        ).toEqual({
            languageCode: 'vi',
            displayName: 'Tiếng Việt',
            kind: 'asr',
        });
    });

    it('returns null without languageCode', () => {
        expect(normalizeYoutubeCaptionTrack({ displayName: 'X' })).toBeNull();
        expect(normalizeYoutubeCaptionTrack({ languageCode: '   ' })).toBeNull();
    });

    it('falls back display name through languageName and name', () => {
        expect(
            normalizeYoutubeCaptionTrack({
                languageCode: 'vi',
                languageName: 'Vietnamese',
            }),
        ).toEqual({
            languageCode: 'vi',
            displayName: 'Vietnamese',
            kind: undefined,
        });
    });
});

it('discovers captions after the iframe API is ready and tolerates partial track metadata', () => {
    const loadModule = vi.fn();
    const getOption = vi
        .fn()
        .mockImplementationOnce(() => {
            throw new Error('captions not ready');
        })
        .mockReturnValueOnce(null)
        .mockReturnValueOnce([
            { languageCode: ' ja ', languageName: ' ', name: ' Japanese ' },
            { languageCode: 'ko', displayName: ' ' },
            { displayName: 'Missing language' },
        ]);
    const setOption = vi.fn();
    const iframe = { loadModule, getOption, setOption } as unknown as YT.Player;
    expect(listYoutubeCaptionTracks(iframe)).toEqual([]);
    expect(listYoutubeCaptionTracks(iframe)).toEqual([]);
    const tracks = listYoutubeCaptionTracks(iframe);
    expect(tracks).toEqual([
        { languageCode: 'ja', displayName: 'Japanese' },
        { languageCode: 'ko', displayName: 'ko' },
    ]);
    setOption.mockImplementationOnce(() => {
        throw new Error('iframe reloading');
    });
    expect(() =>
        applyYoutubeCaptions(iframe, { enabled: true, languageCode: 'ko', tracks }),
    ).not.toThrow();
    applyYoutubeCaptions(iframe, { enabled: true, languageCode: 'ko', tracks });
    expect(setOption).toHaveBeenLastCalledWith('captions', 'track', tracks[1]);
    expect(loadModule).toHaveBeenCalledWith('captions');
});

it('leaves a player without a captions module usable', () => {
    const iframe = {} as YT.Player;
    expect(listYoutubeCaptionTracks(iframe)).toEqual([]);
    expect(() =>
        applyYoutubeCaptions(iframe, { enabled: false, languageCode: 'en' }),
    ).not.toThrow();
});

describe('pickCaptionTrack', () => {
    it('prefers exact language match', () => {
        expect(pickCaptionTrack(SAMPLE_TRACKS, 'vi')?.languageCode).toBe('vi');
    });

    it('falls back to first track', () => {
        expect(pickCaptionTrack(SAMPLE_TRACKS, 'ja')?.languageCode).toBe('en');
    });
});

describe('isCaptionsCapablePlayer', () => {
    it('requires getOption and setOption', () => {
        expect(isCaptionsCapablePlayer({} as YT.Player)).toBe(false);
        expect(
            isCaptionsCapablePlayer({
                getOption: () => [],
                setOption: () => undefined,
            } as unknown as YT.Player),
        ).toBe(true);
    });
});
