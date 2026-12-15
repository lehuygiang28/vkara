const YOUTUBE_HOSTS = new Set([
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'music.youtube.com',
    'youtube-nocookie.com',
    'www.youtube-nocookie.com',
    'youtu.be',
]);

export function parsePlaylistId(input: string | null | undefined): string | null {
    const value = input?.trim();
    if (!value) return null;

    let url: URL;
    try {
        url = new URL(value);
    } catch {
        return null;
    }

    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !YOUTUBE_HOSTS.has(url.hostname))
        return null;

    const listId = url.searchParams.get('list');
    return listId && /^[A-Za-z0-9_-]{10,64}$/.test(listId) ? listId : null;
}
