'use client';

import { useCallback, useSyncExternalStore } from 'react';

/** localStorage keys for the open/closed state of collapsible settings sections. */
export const SETTINGS_SECTION_STORAGE_KEYS = {
    idleBackground: 'vkara:settingsSection:idleBackground',
    advanced: 'vkara:settingsSection:advanced',
    tvMore: 'vkara:settingsSection:tvMore',
} as const;

export type SettingsSectionStorageKey =
    (typeof SETTINGS_SECTION_STORAGE_KEYS)[keyof typeof SETTINGS_SECTION_STORAGE_KEYS];

// Keeps a toggle working for this page session when storage is unavailable or throws.
const sessionState = new Map<string, boolean>();
const listeners = new Set<() => void>();

export function readSettingsSectionOpen(key: SettingsSectionStorageKey): boolean {
    const session = sessionState.get(key);
    if (session !== undefined) return session;
    try {
        return window.localStorage.getItem(key) === '1';
    } catch {
        return false;
    }
}

export function writeSettingsSectionOpen(key: SettingsSectionStorageKey, open: boolean): void {
    sessionState.set(key, open);
    try {
        window.localStorage.setItem(key, open ? '1' : '0');
    } catch {
        // Private mode or a full quota: the session state above still applies.
    }
    for (const listener of listeners) listener();
}

export function resetSettingsSectionOpenForTests(): void {
    sessionState.clear();
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

/** Open state of a collapsible settings section; collapsed by default and before hydration. */
export function useSettingsSectionOpen(
    key: SettingsSectionStorageKey,
): [open: boolean, setOpen: (open: boolean) => void] {
    const open = useSyncExternalStore(
        subscribe,
        () => readSettingsSectionOpen(key),
        () => false,
    );
    const setOpen = useCallback((next: boolean) => writeSettingsSectionOpen(key, next), [key]);
    return [open, setOpen];
}
