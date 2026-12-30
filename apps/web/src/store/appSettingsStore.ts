import type { VideoSource } from '@vkara/youtube';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { createMigratingPersistStorage } from '@/lib/persisted-storage';
import { isExperimentsEnabled } from '@/lib/experiments';

interface AppSettingsState {
    useServerSttVoiceSearch: boolean;
    videoProvider: VideoSource;
    setUseServerSttVoiceSearch: (enabled: boolean) => void;
    setVideoProvider: (provider: VideoSource) => void;
    getEffectiveVideoProvider: () => VideoSource;
}

type LegacyAppSettingsState = AppSettingsState & {
    useWhisperVoiceSearch?: boolean;
};

export const useAppSettingsStore = create<AppSettingsState>()(
    persist(
        (set, get) => ({
            useServerSttVoiceSearch: false,
            videoProvider: 'youtube',
            setUseServerSttVoiceSearch: (enabled) => set({ useServerSttVoiceSearch: enabled }),
            setVideoProvider: (provider) => {
                if (provider === 'tiktok' && !isExperimentsEnabled()) {
                    set({ videoProvider: 'youtube' });
                    return;
                }
                set({ videoProvider: provider });
            },
            getEffectiveVideoProvider: () => {
                if (!isExperimentsEnabled()) {
                    return 'youtube';
                }
                return get().videoProvider;
            },
        }),
        {
            name: 'vkara-app-settings',
            version: 3,
            storage: createJSONStorage(() => createMigratingPersistStorage()),
            partialize: (state) => ({
                useServerSttVoiceSearch: state.useServerSttVoiceSearch,
                videoProvider: state.videoProvider,
            }),
            migrate: (persisted, version) => {
                const state = persisted as LegacyAppSettingsState;
                const videoProvider = state.videoProvider ?? 'youtube';
                let useServerSttVoiceSearch = state.useServerSttVoiceSearch;
                if (typeof useServerSttVoiceSearch !== 'boolean') {
                    useServerSttVoiceSearch = Boolean(state.useWhisperVoiceSearch);
                }
                if (version < 2) {
                    return {
                        ...state,
                        useServerSttVoiceSearch,
                        videoProvider,
                    } as AppSettingsState;
                }
                if (version < 3) {
                    return {
                        ...state,
                        useServerSttVoiceSearch,
                        videoProvider,
                    } as AppSettingsState;
                }
                return {
                    ...state,
                    useServerSttVoiceSearch,
                    videoProvider,
                } as AppSettingsState;
            },
        },
    ),
);