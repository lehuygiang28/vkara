'use client';

import { useEffect, useState } from 'react';

export function useSttAvailable() {
    const [sttAvailable, setSttAvailable] = useState(false);
    const [checked, setChecked] = useState(false);

    useEffect(() => {
        let cancelled = false;

        void (async () => {
            try {
                const response = await fetch('/api/speech/status', { cache: 'no-store' });
                if (!response.ok) {
                    if (!cancelled) {
                        setSttAvailable(false);
                        setChecked(true);
                    }
                    return;
                }
                const data = (await response.json()) as { sttAvailable?: boolean };
                if (!cancelled) {
                    setSttAvailable(Boolean(data.sttAvailable));
                    setChecked(true);
                }
            } catch {
                if (!cancelled) {
                    setSttAvailable(false);
                    setChecked(true);
                }
            }
        })();

        return () => {
            cancelled = true;
        };
    }, []);

    return { sttAvailable, checked };
}