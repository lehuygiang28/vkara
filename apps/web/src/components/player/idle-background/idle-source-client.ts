import { apiGet } from '@/services/client/api-client';

import { normalizeIdleSource, type IdleSource } from './idle-source';

let cachedSource: Promise<IdleSource | null> | undefined;

export function loadIdleSource(): Promise<IdleSource | null> {
    return (cachedSource ??= fetchIdleSource());
}

async function fetchIdleSource(): Promise<IdleSource | null> {
    try {
        const config = await apiGet<{ idlePlaylist?: unknown }>('/config');
        return normalizeIdleSource(config.idlePlaylist);
    } catch {
        return null;
    }
}

export function resetIdleSourceForTests(): void {
    cachedSource = undefined;
}
