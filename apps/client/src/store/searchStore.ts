import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { createMigratingPersistStorage } from '@/lib/persisted-storage';
import { queryClient } from '@/query/client';
import { useCuratedStore } from '@/store/curatedStore';

interface SearchState {
    searchQuery: string;
    isKaraoke: boolean;
    searchOverlayRequestId: number;
    setIsKaraoke: (isKaraoke: boolean, queryOverride?: string) => void;
    performSearch: (query: string) => void;
    requestSearchOverlay: () => void;
    clearSearchResultsForProviderSwitch: () => void;
}

export const useSearchStore = create<SearchState>()(
    persist(
        (set) => ({
            searchQuery: '',
            isKaraoke: true,
            searchOverlayRequestId: 0,

            setIsKaraoke: (isKaraoke, queryOverride) => {
                const override = queryOverride?.trim();
                const active = override || useSearchStore.getState().searchQuery.trim();
                set({
                    isKaraoke,
                    ...(override ? { searchQuery: override } : {}),
                });
                if (active) {
                    useCuratedStore.getState().dismissCuratedStarters();
                }
            },

            performSearch: (query) => {
                const trimmed = query.trim();
                set({ searchQuery: trimmed });
                if (trimmed) {
                    useCuratedStore.getState().dismissCuratedStarters();
                }
            },

            requestSearchOverlay: () =>
                set((state) => ({ searchOverlayRequestId: state.searchOverlayRequestId + 1 })),

            clearSearchResultsForProviderSwitch: () => {
                queryClient.removeQueries({ queryKey: ['search', 'tiktok'] });
            },
        }),
        {
            name: 'search-store',
            version: 1,
            migrate: (persisted) => persisted as SearchState,
            storage: createJSONStorage(() => createMigratingPersistStorage()),
            partialize: (state) => ({ isKaraoke: state.isKaraoke }) as SearchState,
        },
    ),
);
