import type { YouTubeVideo } from '@vkara/youtube';
import { describe, expect, it } from 'vitest';

import {
    foldForVoiceMatch,
    rerankSearchResultsForVoice,
    resolveVoiceSearchQuery,
    scoreVoiceCandidate,
    stripVoiceFillers,
    type VoiceMatchCandidate,
} from '@/lib/voice-query-match';

const candidate = (id: string, title: string, channels: string[]): VoiceMatchCandidate => ({
    id,
    title,
    channels,
});

describe('stripVoiceFillers', () => {
    it('removes leading Vietnamese and English command phrases', () => {
        expect(stripVoiceFillers('tìm bài mỹ tâm karaoke')).toBe('mỹ tâm karaoke');
        expect(stripVoiceFillers('search for blue moon')).toBe('blue moon');
    });

    it('returns empty when only fillers remain', () => {
        expect(stripVoiceFillers('cho tôi nghe')).toBe('');
    });

    it('returns empty for blank input', () => {
        expect(stripVoiceFillers('   ')).toBe('');
    });

    it('does not strip fillers that only share a prefix with real words', () => {
        expect(stripVoiceFillers('playful lyrics')).toBe('playful lyrics');
    });
});

describe('foldForVoiceMatch', () => {
    it('folds Vietnamese diacritics and đ', () => {
        expect(foldForVoiceMatch('Mỹ Tâm đẹp')).toBe('my tam dep');
    });

    it('returns empty output for empty input', () => {
        expect(foldForVoiceMatch('')).toBe('');
    });
});

describe('resolveVoiceSearchQuery', () => {
    const library: VoiceMatchCandidate[] = [
        candidate('v1', 'Mỹ Tâm — Ước Gì', ['Mỹ Tâm Official']),
        candidate('v2', 'Blue Moon', ['Frank Sinatra Karaoke']),
    ];

    it('builds from matched title and channel without extra karaoke when karaoke mode is on', () => {
        const result = resolveVoiceSearchQuery('mở bài mỹ tâm ước gì', library, { isKaraoke: true });
        expect(result.matchedVideoId).toBe('v1');
        expect(result.confidence).toBeGreaterThanOrEqual(0.55);
        expect(result.searchQuery).toContain('Mỹ Tâm');
        expect(result.searchQuery.toLowerCase()).not.toContain('karaoke');
    });

    it('matches English titles when confidence is high enough', () => {
        const result = resolveVoiceSearchQuery('play blue moon', library, { isKaraoke: true });
        expect(result.matchedVideoId).toBe('v2');
        expect(result.searchQuery).toBe('Blue Moon');
    });

    it('suffixes karaoke on fallback only when karaoke mode is off', () => {
        expect(resolveVoiceSearchQuery('random words', library, { isKaraoke: true }).searchQuery).toBe(
            'random words',
        );
        expect(resolveVoiceSearchQuery('random words', library, { isKaraoke: false }).searchQuery).toBe(
            'random words karaoke',
        );
    });

    it('does not duplicate karaoke when the cleaned transcript already includes it and mode is off', () => {
        const result = resolveVoiceSearchQuery('random words karaoke', library, { isKaraoke: false });
        expect(result.searchQuery).toBe('random words karaoke');
    });

    it('ignores generic karaoke channel names when building the query', () => {
        const genericOnly = [candidate('k1', 'My Song', ['Official Karaoke'])];
        const result = resolveVoiceSearchQuery('my song', genericOnly);
        expect(result.matchedVideoId).toBe('k1');
        expect(result.searchQuery.toLowerCase()).not.toMatch(/official karaoke/);
    });

    it('falls back to cleaned transcript without karaoke suffix when karaoke mode is on', () => {
        const result = resolveVoiceSearchQuery('random words', library, { isKaraoke: true });
        expect(result.matchedVideoId).toBeNull();
        expect(result.searchQuery).toBe('random words');
    });

    it('returns empty search when fillers leave nothing', () => {
        expect(resolveVoiceSearchQuery('cho tôi nghe', library)).toEqual({
            searchQuery: '',
            matchedVideoId: null,
            confidence: 0,
        });
    });
});

describe('scoreVoiceCandidate', () => {
    it('returns a positive overlap score for matching titles', () => {
        const target = candidate('x', 'Blue Moon', ['Studio Karaoke']);
        expect(scoreVoiceCandidate('blue moon', target)).toBeGreaterThan(0);
    });

    it('returns no token overlap when the query is empty', () => {
        const target = candidate('x', 'Blue Moon', ['Studio Karaoke']);
        expect(scoreVoiceCandidate('', target)).toBeLessThan(0.55);
    });

    it('uses only the title when every channel name is generic karaoke labeling', () => {
        const target = candidate('x', 'My Track', ['Official Karaoke', 'Lyrics MV']);
        expect(scoreVoiceCandidate('my track', target)).toBeGreaterThan(0.9);
    });

    it('adds an NFC substring bonus when diacritics differ but text matches', () => {
        const target = candidate('x', 'Mỹ Tâm', ['V-pop']);
        expect(scoreVoiceCandidate('my tam', target)).toBeGreaterThan(0.55);
    });
});

describe('rerankSearchResultsForVoice', () => {
    const results: YouTubeVideo[] = [
        {
            id: 'a',
            title: 'Other',
            duration: 1,
            duration_formatted: '0:01',
            type: 'video',
            uploadedAt: '',
            url: 'https://example.com/a',
            views: 1,
            thumbnails: [],
            channels: [],
        },
        {
            id: 'b',
            title: 'Match',
            duration: 1,
            duration_formatted: '0:01',
            type: 'video',
            uploadedAt: '',
            url: 'https://example.com/b',
            views: 1,
            thumbnails: [],
            channels: [],
        },
    ];

    it('moves a confident local match to the front', () => {
        expect(rerankSearchResultsForVoice(results, 'b').map((v) => v.id)).toEqual(['b', 'a']);
    });

    it('leaves ordering unchanged without a match id', () => {
        expect(rerankSearchResultsForVoice(results, null)).toBe(results);
    });

    it('does not reorder when the match is already first', () => {
        expect(rerankSearchResultsForVoice(results, 'a').map((v) => v.id)).toEqual(['a', 'b']);
    });

    it('leaves ordering unchanged when the match id is absent from results', () => {
        expect(rerankSearchResultsForVoice(results, 'missing').map((v) => v.id)).toEqual(['a', 'b']);
    });
});