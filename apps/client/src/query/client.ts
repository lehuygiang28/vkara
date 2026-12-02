import { QueryClient } from '@tanstack/react-query';

/** One cache for server data. Room state stays on the WebSocket store. */
export const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            retry: 1,
            staleTime: 60_000,
            refetchOnWindowFocus: false,
        },
    },
});
