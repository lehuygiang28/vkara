declare global {
    interface Window {
        __VKARA_IDLE_PLAYLIST_URL__?: string;
    }
}

/** The test/dev-only window override is ignored in production. */
export function resolveIdlePlaylistUrl(): string {
    if (
        process.env.NODE_ENV !== 'production' &&
        typeof window !== 'undefined' &&
        typeof window.__VKARA_IDLE_PLAYLIST_URL__ === 'string'
    ) {
        return window.__VKARA_IDLE_PLAYLIST_URL__;
    }

    return process.env.NEXT_PUBLIC_VKARA_IDLE_PLAYLIST_URL ?? '';
}
