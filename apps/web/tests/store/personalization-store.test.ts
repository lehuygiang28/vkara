// @vitest-environment happy-dom
import type { YouTubeVideo } from '@vkara/youtube';
import { beforeEach, expect, it, vi } from 'vitest';
import { PERSIST_STORE_KEYS } from '@/lib/persisted-storage';

const first: YouTubeVideo = {
    id: 'first',
    title: 'First song',
    duration: 195,
    duration_formatted: '3:15',
    type: 'video',
    uploadedAt: '2 days ago',
    url: 'https://www.youtube.com/watch?v=first',
    views: 200,
    channels: [{ name: 'Duet Studio', verified: true }],
    thumbnails: [{ url: 'https://i.ytimg.com/vi/first/hqdefault.jpg' }],
};

beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
});

it('recalls the latest spelling per search mode and removes both modes for a forgotten query', async () => {
    const { usePersonalizationStore, getPersonalizationProfile } = await import('@/store/personalizationStore');
    const { recordSearch, removeSearchHistory } = usePersonalizationStore.getState();

    recordSearch('duet', false);
    recordSearch('ballad', true);
    recordSearch('duet', true);
    recordSearch('  Duet  ', false);
    recordSearch('  ', false);

    expect(getPersonalizationProfile().searchHistory).toMatchObject([
        { query: 'Duet', isKaraoke: false },
        { query: 'duet', isKaraoke: true },
        { query: 'ballad', isKaraoke: true },
    ]);

    removeSearchHistory(' DUET ');
    expect(getPersonalizationProfile().searchHistory).toMatchObject([
        { query: 'ballad', isKaraoke: true },
    ]);
});

it('restores recent playable videos and scores after reload, and persists a full personalization reset', async () => {
    const { usePersonalizationStore } = await import('@/store/personalizationStore');
    const { recordEngagement, recordSearch } = usePersonalizationStore.getState();
    const second: YouTubeVideo = {
        ...first,
        id: 'second',
        url: 'https://www.youtube.com/watch?v=second',
        channels: [{ name: 'Karaoke Club', verified: false }],
    };
    const updatedFirst = { ...first, title: 'Updated first song' };
    recordSearch('duet', true);
    recordEngagement(first, 'queue');
    recordEngagement(second, 'play');
    recordEngagement(updatedFirst, 'play');

    vi.resetModules();
    const reloaded = await import('@/store/personalizationStore');
    expect(reloaded.usePersonalizationStore.getState().recentVideos).toEqual([updatedFirst, second]);
    expect(reloaded.getPersonalizationProfile()).toMatchObject({
        searchHistory: [{ query: 'duet', isKaraoke: true }],
        channelScores: { 'duet studio': 4, 'karaoke club': 3 },
        recentVideos: [{ id: 'first', title: 'Updated first song' }, { id: 'second' }],
    });

    reloaded.usePersonalizationStore.getState().clearPersonalization();
    vi.resetModules();
    const reset = await import('@/store/personalizationStore');
    expect(reset.getPersonalizationProfile()).toEqual({
        searchHistory: [],
        channelScores: {},
        recentVideos: [],
    });
});

it('recovers suggestions after a corrupt storage write and still lets the user forget them', async () => {
    const { usePersonalizationStore } = await import('@/store/personalizationStore');
    usePersonalizationStore.getState().recordSearch('duet', true);
    localStorage.setItem(PERSIST_STORE_KEYS.personalization, '{broken');

    vi.resetModules();
    const recovered = await import('@/store/personalizationStore');
    expect(recovered.getPersonalizationProfile().searchHistory).toMatchObject([{ query: 'duet' }]);
    recovered.usePersonalizationStore.getState().removeSearchHistory('duet');

    vi.resetModules();
    const reloaded = await import('@/store/personalizationStore');
    expect(reloaded.getPersonalizationProfile().searchHistory).toEqual([]);
});
