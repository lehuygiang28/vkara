import { useEffect, useMemo, useState } from 'react';
import type { Room } from '@vkara/room';

import { useIdleSound } from './idle-sound';
import { idleSourceKey, type IdleSource } from './idle-source';
import { loadIdleSource } from './idle-source-client';
import { DEFAULT_IDLE_START_SECONDS } from './idle-playlist-order';
import { publishIdlePlaybackOptions } from './idle-playback-options';
import { IDLE_OVERLAY_AUTO_HIDE_MS } from './use-idle-overlay-auto-hide';

// Compare playlist contents across room snapshots, which deserialize fresh objects and arrays.
export function selectIdleBackgroundSettings({ room }: { room?: Pick<Room, 'idleBackground'> | null }) {
    const settings = room?.idleBackground;
    const playlist = settings?.playlist;
    return {
        enabled: settings?.enabled ?? true,
        defaultMuted: settings?.defaultMuted ?? true,
        timeoutMs: settings?.autoHideMinutes === undefined
            ? IDLE_OVERLAY_AUTO_HIDE_MS
            : settings.autoHideMinutes * 60_000,
        shuffle: settings?.shuffle ?? true,
        startAtSeconds: settings?.startAtSeconds ?? DEFAULT_IDLE_START_SECONDS,
        listId: playlist?.type === 'playlist' ? playlist.listId : undefined,
        videoIds: playlist?.type === 'videos' ? playlist.videoIds.join(',') : undefined,
    };
}

export function useIdleBackground(
    idle: boolean,
    settings: ReturnType<typeof selectIdleBackgroundSettings>,
): {
    active: boolean;
    source: IdleSource | null;
    onFailure: () => void;
    playing: boolean;
    onPlaying: () => void;
    muted: boolean;
    toggleMuted: () => void;
    timeoutMs: number;
} {
    const { enabled, defaultMuted, timeoutMs, listId, videoIds } = settings;
    // The hosts render <IdleBackgroundPlayer> without playback props and live outside this
    // folder, so publish the room's playback options here for the player to read.
    publishIdlePlaybackOptions({
        shuffle: settings.shuffle ?? true,
        startAtSeconds: settings.startAtSeconds ?? DEFAULT_IDLE_START_SECONDS,
    });

    const [hasBeenIdle, setHasBeenIdle] = useState(idle);
    const [serverSource, setServerSource] = useState<IdleSource | null>(null);
    const [failedKey, setFailedKey] = useState<string | null>(null);
    const [playingKey, setPlayingKey] = useState<string | null>(null);
    const { muted, toggle } = useIdleSound(defaultMuted);
    const roomSource = useMemo<IdleSource | null>(() => {
        if (listId) return { type: 'playlist', listId };
        if (videoIds) return { type: 'videos', videoIds: videoIds.split(',') };
        return null;
    }, [listId, videoIds]);

    if (idle && !hasBeenIdle) setHasBeenIdle(true);

    const needsConfig = hasBeenIdle && enabled && roomSource === null;
    useEffect(() => {
        if (!needsConfig) return;

        let cancelled = false;
        void loadIdleSource().then((result) => {
            if (!cancelled) setServerSource(result);
        });
        return () => {
            cancelled = true;
        };
    }, [needsConfig]);

    const source = enabled ? roomSource ?? serverSource : null;
    const key = source ? idleSourceKey(source) : null;
    const active = idle && key !== null && failedKey !== key;
    if (failedKey !== null && failedKey !== key) setFailedKey(null);
    if (playingKey !== null && (!active || playingKey !== key)) setPlayingKey(null);

    return {
        active,
        source,
        onFailure: () => setFailedKey(key),
        playing: active && playingKey === key,
        onPlaying: () => {
            if (active) setPlayingKey(key);
        },
        muted,
        toggleMuted: toggle,
        timeoutMs,
    };
}
