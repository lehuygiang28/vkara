import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { YouTubeVideo } from '@vkara/youtube';

import {
    collectVoiceContextPhrases,
    collectVoiceSearchCandidates,
    prefetchCuratedVoiceCandidates,
} from '@/lib/voice-search-candidates';

const video = (id: string, title: string): YouTubeVideo => ({
    id,
    title,
    duration: 60,
    duration_formatted: '1:00',
    type: 'video',
    uploadedAt: '',
    url: `https://www.youtube.com/watch?v=${id}`,
    views: 0,
    channels: [{ name: 'Channel', verified: false }],
    thumbnails: [],
});

const roomState = {
    room: {
        playingNow: video('a', 'Playing'),
        videoQueue: [video('b', 'Queued')],
        historyQueue: [video('c', 'History')],
    } as {
        playingNow: YouTubeVideo | null;
        videoQueue: YouTubeVideo[];
        historyQueue: YouTubeVideo[];
    } | null,
};

vi.mock('@/store/youtubeStore', () => ({
    useYouTubeStore: {
        getState: () => ({ room: roomState.room }),
    },
}));

vi.mock('@/store/cabinetStore', () => ({
    useCabinetStore: {
        getState: () => ({ videos: [video('d', 'Cabinet')] }),
    },
}));

vi.mock('@/store/personalizationStore', () => ({
    usePersonalizationStore: {
        getState: () => ({ recentVideos: [video('e', 'Recent')] }),
    },
}));

const fetchPlaylistDetails = vi.fn();

vi.mock('@/services/youtube-api', () => ({
    fetchPlaylistDetails: (...args: unknown[]) => fetchPlaylistDetails(...args),
}));

vi.mock('@vkara/curated-playlists', () => ({
    getCuratedCatalogsForLocale: () => [
        { id: 'karaoke', suggestLocales: ['vi'], playlists: ['https://youtube.com/playlist?list=pl1'] },
    ],
}));

beforeEach(() => {
    roomState.room = {
        playingNow: video('a', 'Playing'),
        videoQueue: [video('b', 'Queued')],
        historyQueue: [video('c', 'History')],
    };
    fetchPlaylistDetails.mockReset();
    fetchPlaylistDetails.mockResolvedValue({ videos: [video('f', 'Curated')] });
});

describe('collectVoiceSearchCandidates', () => {
    it('deduplicates room, cabinet, recent, and cached curated videos', () => {
        const candidates = collectVoiceSearchCandidates();
        expect(candidates.map((c) => c.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    it('builds context phrases from titles and channels', () => {
        const phrases = collectVoiceContextPhrases(8);
        expect(phrases).toContain('Playing');
        expect(phrases).toContain('Channel');
        expect(phrases.length).toBeLessThanOrEqual(8);
    });

    it('returns only cabinet and recent videos when there is no active room', () => {
        roomState.room = null;
        const candidates = collectVoiceSearchCandidates();
        expect(candidates.map((c) => c.id)).toEqual(['d', 'e']);
    });

});

describe('prefetchCuratedVoiceCandidates', () => {
    it('loads playlist videos into the candidate cache', async () => {
        await prefetchCuratedVoiceCandidates('vi');
        expect(fetchPlaylistDetails).toHaveBeenCalled();
        const after = collectVoiceSearchCandidates();
        expect(after.some((c) => c.id === 'f')).toBe(true);
    });

    it('ignores playlist failures', async () => {
        fetchPlaylistDetails.mockRejectedValueOnce(new Error('network'));
        await expect(prefetchCuratedVoiceCandidates('en')).resolves.toBeUndefined();
    });

    it('skips refetching playlists already in the cache', async () => {
        await prefetchCuratedVoiceCandidates('vi');
        fetchPlaylistDetails.mockClear();
        await prefetchCuratedVoiceCandidates('vi');
        expect(fetchPlaylistDetails).not.toHaveBeenCalled();
    });
});