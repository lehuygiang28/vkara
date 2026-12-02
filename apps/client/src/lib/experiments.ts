import { useQuery } from '@tanstack/react-query';

import { queryClient } from '@/query/client';
import { queryKeys } from '@/query/keys';
import { apiGet } from '@/services/client/api-client';

type ExperimentsConfig = {
    experimentsEnabled: boolean;
};

export function useExperimentsConfigQuery() {
    return useQuery({
        queryKey: queryKeys.config,
        queryFn: ({ signal }) => apiGet<ExperimentsConfig>('/config', signal),
        staleTime: Infinity,
        retry: false,
    });
}

/** Experiments turn on only after the room config says they are on. */
export function isExperimentsEnabled(): boolean {
    return queryClient.getQueryData<ExperimentsConfig>(queryKeys.config)?.experimentsEnabled === true;
}

export function useExperimentsEnabled(): boolean {
    const config = useExperimentsConfigQuery();
    return config.data?.experimentsEnabled === true;
}
