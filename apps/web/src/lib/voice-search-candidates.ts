import type { YouTubeVideo } from '@vkara/youtube';
import { getCuratedCatalogsForLocale, type UiLocale } from '@vkara/curated-playlists';

import { fetchPlaylistDetails } from '@/services/youtube-api';
import type { VoiceMatchCandidate } from '@/lib/voice-query-match';
import { useCabinetStore } from '@/store/cabinetStore';
import { usePersonalizationStore } from '@/store/personalizationStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const curatedVideoCache = new Map<string, YouTubeVideo[]>();
let curatedPrefetchGeneration = 0;

function toCandidate(video: YouTubeVideo): VoiceMatchCandidate {
    return {
        id: video.id,
        title: video.title,
        channels: (video.channels ?? []).map((channel) => channel.name).filter(Boolean),
    };
}

export function collectVoiceSearchCandidates(): VoiceMatchCandidate[] {
    const room = useYouTubeStore.getState().room;
    const fromRoom: YouTubeVideo[] = [];
    if (room?.playingNow) {
        fromRoom.push(room.playingNow);
    }
    if (room?.videoQueue?.length) {
        fromRoom.push(...room.videoQueue);
    }
    if (room?.historyQueue?.length) {
        fromRoom.push(...room.historyQueue);
    }

    const cabinet = useCabinetStore.getState().videos;
    const { recentVideos } = usePersonalizationStore.getState();

    const curatedVideos = [...curatedVideoCache.values()].flat();

    const seen = new Set<string>();
    const ordered: VoiceMatchCandidate[] = [];
    for (const video of [...fromRoom, ...cabinet, ...curatedVideos, ...recentVideos]) {
        if (!video?.id || seen.has(video.id)) {
            continue;
        }
        seen.add(video.id);
        ordered.push(toCandidate(video));
    }
    return ordered;
}

export function collectVoiceContextPhrases(limit = 32): string[] {
    const phrases: string[] = [];
    for (const candidate of collectVoiceSearchCandidates()) {
        phrases.push(candidate.title);
        for (const channel of candidate.channels) {
            if (channel.trim()) {
                phrases.push(channel.trim());
            }
        }
        if (phrases.length >= limit) {
            break;
        }
    }
    return phrases.slice(0, limit);
}

export async function prefetchCuratedVoiceCandidates(locale: UiLocale): Promise<void> {
    const generation = ++curatedPrefetchGeneration;
    const catalogs = getCuratedCatalogsForLocale(locale);
    const urls = [...new Set(catalogs.flatMap((c) => c.playlists))];

    await Promise.all(
        urls.map(async (url) => {
            if (curatedVideoCache.has(url)) {
                return;
            }
            try {
                const details = await fetchPlaylistDetails(url, { videoLimit: 40 });
                if (generation !== curatedPrefetchGeneration) {
                    return;
                }
                curatedVideoCache.set(url, details.videos ?? []);
            } catch {
                // Lazy cache: ignore playlist failures.
            }
        }),
    );
}