import { QueryClient } from '@tanstack/react-query';

/** One cache for YouTube and playlist reads. Room state stays on the WebSocket store. */
export const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            retry: 1,
            staleTime: 60_000,
            gcTime: 30 * 60_000,
            refetchOnWindowFocus: false,
        },
    },
});
