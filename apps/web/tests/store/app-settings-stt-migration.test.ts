import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createMigratingPersistStorage, PERSIST_STORE_KEYS } from '@/lib/persisted-storage';

function createMapStorage(): Storage {
    const map = new Map<string, string>();
    return {
        get length() {
            return map.size;
        },
        clear() {
            map.clear();
        },
        getItem(key: string) {
            return map.get(key) ?? null;
        },
        key(index: number) {
            return [...map.keys()][index] ?? null;
        },
        removeItem(key: string) {
            map.delete(key);
        },
        setItem(key: string, value: string) {
            map.set(key, value);
        },
    } as Storage;
}

describe('app settings STT migration', () => {
    const storage = createMapStorage();

    beforeEach(() => {
        storage.clear();
        vi.stubGlobal('localStorage', storage);
        vi.resetModules();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('maps legacy useWhisperVoiceSearch through persisted storage normalization', async () => {
        const envelope = JSON.stringify({
            state: { useWhisperVoiceSearch: true, videoProvider: 'youtube' },
            version: 2,
        });
        storage.setItem(PERSIST_STORE_KEYS.appSettings, envelope);
        const raw = createMigratingPersistStorage().getItem(PERSIST_STORE_KEYS.appSettings);
        if (typeof raw !== 'string') throw new Error('Expected migrated settings');
        const parsed = JSON.parse(raw) as { state: { useServerSttVoiceSearch: boolean } };
        expect(parsed.state.useServerSttVoiceSearch).toBe(true);
        expect(parsed.state).not.toHaveProperty('useWhisperVoiceSearch');
    });

    it('prefers useServerSttVoiceSearch when both legacy and new keys exist', async () => {
        const envelope = JSON.stringify({
            state: {
                useWhisperVoiceSearch: true,
                useServerSttVoiceSearch: false,
                videoProvider: 'youtube',
            },
            version: 2,
        });
        storage.setItem(PERSIST_STORE_KEYS.appSettings, envelope);
        const raw = createMigratingPersistStorage().getItem(PERSIST_STORE_KEYS.appSettings);
        if (typeof raw !== 'string') throw new Error('Expected migrated settings');
        const parsed = JSON.parse(raw) as { state: { useServerSttVoiceSearch: boolean } };
        expect(parsed.state.useServerSttVoiceSearch).toBe(false);
    });

    it.each([
        { legacy: true, expected: true },
        { legacy: false, expected: false },
        { legacy: undefined, expected: false },
    ])('hydrates zustand migrate from legacy flag (%s)', async ({ legacy, expected }) => {
        const state: Record<string, unknown> = { videoProvider: 'youtube' };
        if (legacy !== undefined) {
            state.useWhisperVoiceSearch = legacy;
        }
        storage.setItem(
            PERSIST_STORE_KEYS.appSettings,
            JSON.stringify({ state, version: versionFor(legacy) }),
        );

        const { useAppSettingsStore } = await import('@/store/appSettingsStore');
        await useAppSettingsStore.persist.rehydrate();
        expect(useAppSettingsStore.getState().useServerSttVoiceSearch).toBe(expected);
    });

    it('restores legacy settings from backup and rewrites the primary key', () => {
        const envelope = JSON.stringify({
            state: { useWhisperVoiceSearch: true, videoProvider: 'tiktok' },
            version: 1,
        });
        storage.setItem(`${PERSIST_STORE_KEYS.appSettings}.bak`, envelope);
        const raw = createMigratingPersistStorage().getItem(PERSIST_STORE_KEYS.appSettings);
        expect(typeof raw).toBe('string');
        expect(JSON.parse(raw as string).state).toMatchObject({
            useServerSttVoiceSearch: true,
            videoProvider: 'tiktok',
        });
        expect(storage.getItem(PERSIST_STORE_KEYS.appSettings)).toBe(raw as string);
    });
});

function versionFor(legacy: boolean | undefined): number {
    if (legacy === undefined) {
        return 0;
    }
    return 2;
}