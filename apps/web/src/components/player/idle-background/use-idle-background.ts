import { useEffect, useState } from 'react';

import { useIdleSound } from './idle-sound';
import { idleSourceKey, type IdleSource } from './idle-source';
import { loadIdleSource } from './idle-source-client';

export function useIdleBackground(idle: boolean): {
    active: boolean;
    source: IdleSource | null;
    onFailure: () => void;
    playing: boolean;
    onPlaying: () => void;
    muted: boolean;
    toggleMuted: () => void;
} {
    const [hasBeenIdle, setHasBeenIdle] = useState(idle);
    const [source, setSource] = useState<IdleSource | null>(null);
    const [failedKey, setFailedKey] = useState<string | null>(null);
    const [playingKey, setPlayingKey] = useState<string | null>(null);
    const { muted, toggle } = useIdleSound();

    if (idle && !hasBeenIdle) setHasBeenIdle(true);

    useEffect(() => {
        if (!hasBeenIdle) return;

        let cancelled = false;
        void loadIdleSource().then((result) => {
            if (!cancelled) setSource(result);
        });
        return () => {
            cancelled = true;
        };
    }, [hasBeenIdle]);

    const key = source ? idleSourceKey(source) : null;
    const active = idle && key !== null && failedKey !== key;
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
    };
}
