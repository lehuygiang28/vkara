import { isValidYoutubeVideoId, WATCH_VIDEOS_ID_LIMIT } from '@vkara/youtube';

export type IdleSource =
    | { type: 'playlist'; listId: string }
    | { type: 'videos'; videoIds: string[] };

export function normalizeIdleSource(value: unknown): IdleSource | null {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !('type' in value))
        return null;

    if (value.type === 'playlist' && 'listId' in value) {
        const { listId } = value;
        if (typeof listId === 'string' && /^[A-Za-z0-9_-]{10,64}$/.test(listId)) {
            return { type: 'playlist', listId };
        }
    }

    if (value.type === 'videos' && 'videoIds' in value && Array.isArray(value.videoIds)) {
        if (value.videoIds.length > WATCH_VIDEOS_ID_LIMIT) return null;
        const videoIds = value.videoIds.filter(
            (id: unknown): id is string => typeof id === 'string' && isValidYoutubeVideoId(id),
        );
        if (videoIds.length) return { type: 'videos', videoIds };
    }

    return null;
}

export function idleSourceKey(source: IdleSource): string {
    return source.type === 'playlist'
        ? `playlist:${source.listId}`
        : `videos:${source.videoIds.join(',')}`;
}
