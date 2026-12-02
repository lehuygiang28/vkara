import { Client, VideoCompact } from 'youtubei';
import youtubeSr from 'youtube-sr';
import { buildYouTubeThumbnails, formatSeconds, type YouTubeVideo } from '@vkara/youtube';

import { advancePage, rememberPage } from './continuation-cache';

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

export async function playlistVideos(playlistUrlOrId: string): Promise<YouTubeVideo[]> {
    const playlist = await client.getPlaylist(playlistUrlOrId);
    if (!playlist || !playlist.videos || !('items' in playlist.videos)) return [];
    return playlist.videos.items.flatMap((item) => {
        const mapped = toVideo(item);
        return mapped ? [mapped] : [];
    });
}
