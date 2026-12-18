import { isValidYoutubeVideoId, isWatchVideosHost, WATCH_VIDEOS_ID_LIMIT } from '@vkara/youtube';

export const DEFAULT_IDLE_PLAYLIST_URL =
    'https://youtube.com/playlist?list=PLRifuE5ieefo&si=swIKUIrOOYLj86b8';

export type IdlePlaylistSource =
    | { type: 'playlist'; listId: string }
    | { type: 'videos'; videoIds: string[] };

export function parseIdlePlaylistUrl(raw: string): IdlePlaylistSource | null {
    let url: URL;
    try {
        url = new URL(raw.trim());
    } catch {
        return null;
    }

    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

    const host = url.hostname.toLowerCase();
    const watchVideosHost = isWatchVideosHost(host);
    if (
        !watchVideosHost &&
        !['youtu.be', 'youtube-nocookie.com', 'www.youtube-nocookie.com'].includes(host)
    ) {
        return null;
    }

    if (watchVideosHost && url.pathname.replace(/\/+$/, '') === '/watch_videos') {
        const tokens = url.searchParams.get('video_ids')?.split(',') ?? [];
        const videoIds = [...new Set(tokens.filter(isValidYoutubeVideoId))].slice(
            0,
            WATCH_VIDEOS_ID_LIMIT,
        );
        return videoIds.length ? { type: 'videos', videoIds } : null;
    }

    const listId = url.searchParams.get('list');
    return listId && /^[A-Za-z0-9_-]{10,64}$/.test(listId) ? { type: 'playlist', listId } : null;
}

export function resolveIdlePlaylist(raw: string | undefined): IdlePlaylistSource | null {
    return parseIdlePlaylistUrl(raw ?? DEFAULT_IDLE_PLAYLIST_URL);
}
