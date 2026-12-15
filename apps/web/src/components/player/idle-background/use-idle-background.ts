import { useEffect, useState } from 'react';

import { idleSourceKey, type IdleSource } from './idle-source';
import { loadIdleSource } from './idle-source-client';

export function useIdleBackground(idle: boolean): {
    active: boolean;
    source: IdleSource | null;
    onFailure: () => void;
} {
    const [hasBeenIdle, setHasBeenIdle] = useState(idle);
    const [source, setSource] = useState<IdleSource | null>(null);
    const [failedKey, setFailedKey] = useState<string | null>(null);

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
    return {
        active: idle && key !== null && failedKey !== key,
        source,
        onFailure: () => setFailedKey(key),
    };
}
