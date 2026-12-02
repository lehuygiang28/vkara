import { Client, VideoCompact } from 'youtubei';
import youtubeSr from 'youtube-sr';
import { buildYouTubeThumbnails, formatSeconds, type YouTubeVideo } from '@vkara/youtube';

import { advancePage, rememberPage } from './continuation-cache.ts';
import { collectPages } from './playlist-pages.ts';

const client = new Client({ oauth: { enabled: false } });

const searches = new Map<string, Awaited<ReturnType<Client['search']>>>();
const relatedPages = new Map<string, Awaited<ReturnType<Client['getVideo']>>>();

export function toVideo(item: VideoCompact): YouTubeVideo | null {
    if (!item.id) return null;
    const channelName = item.channel?.name || item.channels?.[0]?.name || 'YouTube';
    return {
        id: item.id,
        duration: item.duration ?? 0,
        duration_formatted: formatSeconds(item.duration),
        title: item.title || item.id,
        type: item.isShort ? 'short' : 'video',
        uploadedAt: item.uploadDate ?? '',
        url: `https://www.youtube.com/watch?v=${item.id}`,
        views: item.viewCount ?? 0,
        channels: [{ name: channelName, verified: false }],
        thumbnails: buildYouTubeThumbnails(item.id),
        isLive: item.isLive || undefined,
        source: 'youtube',
    };
}

export async function searchVideos(query: string, continuation?: string) {
    if (continuation) {
        const saved = searches.get(continuation);
        if (!saved) return { items: [], continuation: null };
        const loaded = await saved.next();
        const items = loaded.flatMap((item) => {
            const mapped = item instanceof VideoCompact ? toVideo(item) : null;
            return mapped ? [mapped] : [];
        });
        const nextToken = saved.continuation ?? null;
        advancePage(searches, continuation, saved, nextToken);
        return { items, continuation: nextToken };
    }
    const page = await client.search(query, { type: 'video' });
    const token = page.continuation ?? null;
    rememberPage(searches, token, page);
    const items = page.items.flatMap((item) => {
        const mapped = item instanceof VideoCompact ? toVideo(item) : null;
        return mapped ? [mapped] : [];
    });
    return { items, continuation: token };
}

export async function suggestQueries(query: string): Promise<string[]> {
    return youtubeSr.getSuggestions(query);
}

export async function relatedVideos(videoId: string, continuation?: string) {
    if (continuation) {
        const saved = relatedPages.get(continuation);
        if (!saved) return { items: [], continuation: null };
        const loaded = await saved.related.next(20);
        const items = loaded.flatMap((item) => {
            const mapped = item instanceof VideoCompact ? toVideo(item) : null;
            return mapped ? [mapped] : [];
        });
        const nextToken = saved.related.continuation ?? null;
        advancePage(relatedPages, continuation, saved, nextToken);
        return { items, continuation: nextToken };
    }
    const video = await client.getVideo(videoId);
    if (!video) return { items: [], continuation: null };
    const token = video.related.continuation ?? null;
    rememberPage(relatedPages, token, video);
    const items = video.related.items.flatMap((item) => {
        const mapped = item instanceof VideoCompact ? toVideo(item) : null;
        return mapped ? [mapped] : [];
    });
    return { items, continuation: token };
}

export type PlaylistPayload = {
    playlist: { id: string; title: string; videoCount: number };
    videos: YouTubeVideo[];
};

function mapVideos(items: VideoCompact[]): YouTubeVideo[] {
    return items.flatMap((item) => {
        const mapped = toVideo(item);
        return mapped ? [mapped] : [];
    });
}

export async function playlistDetails(
    playlistUrlOrId: string,
    options?: { videoLimit?: number; fetchAll?: boolean },
): Promise<PlaylistPayload> {
    const playlist = await client.getPlaylist(playlistUrlOrId);
    const title = playlist?.title || playlistUrlOrId;
    const id = playlist?.id || playlistUrlOrId;
    const pages = playlist?.videos;
    if (!pages || !('items' in pages)) {
        return { playlist: { id, title, videoCount: 0 }, videos: [] };
    }

    const videos = await collectPages(
        async (continuation) => {
            if (!continuation) {
                return {
                    items: mapVideos(pages.items),
                    continuation: pages.continuation ?? null,
                };
            }
            const loaded = await pages.next();
            return {
                items: mapVideos(loaded),
                continuation: pages.continuation ?? null,
            };
        },
        { limit: options?.videoLimit, fetchAll: options?.fetchAll === true },
    );

    return {
        playlist: { id, title, videoCount: videos.length },
        videos,
    };
}

export async function playlistVideos(
    playlistUrlOrId: string,
    options?: { videoLimit?: number; fetchAll?: boolean },
): Promise<YouTubeVideo[]> {
    const details = await playlistDetails(playlistUrlOrId, options);
    return details.videos;
}
