import { useEffect } from 'react';

import { useExperimentsConfigQuery } from '@/lib/experiments';
import { reconcileVideoProviderWithExperiments } from '@/lib/reconcile-experiments-provider';

/** Read the room config, then drop a TikTok provider when experiments are off. */
export function useExperimentsProviderReconciliation(): void {
    const config = useExperimentsConfigQuery();

    useEffect(() => {
        if (config.isSuccess || config.isError) {
            reconcileVideoProviderWithExperiments();
        }
    }, [config.isSuccess, config.isError, config.data?.experimentsEnabled]);
}
