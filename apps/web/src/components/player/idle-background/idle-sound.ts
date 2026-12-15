import { useSyncExternalStore } from 'react';

export const IDLE_SOUND_STORAGE_KEY = 'vkara:idleBgMuted';

let muted: boolean | undefined;
let listening = false;
const subscribers = new Set<() => void>();

export function readIdleSoundMuted(): boolean {
    if (typeof window === 'undefined') return true;
    try {
        return localStorage.getItem(IDLE_SOUND_STORAGE_KEY) !== '0';
    } catch {
        return true;
    }
}

function getSnapshot(): boolean {
    return (muted ??= readIdleSoundMuted());
}

function notify() {
    for (const subscriber of subscribers) subscriber();
}

function onStorage(event: StorageEvent) {
    if (event.key !== IDLE_SOUND_STORAGE_KEY) return;
    muted = event.newValue !== '0';
    notify();
}

function subscribe(subscriber: () => void) {
    if (!listening && typeof window !== 'undefined') {
        window.addEventListener('storage', onStorage);
        listening = true;
    }
    subscribers.add(subscriber);
    return () => { subscribers.delete(subscriber); };
}

function toggle() {
    if (typeof window === 'undefined') return;
    muted = !getSnapshot();
    try {
        localStorage.setItem(IDLE_SOUND_STORAGE_KEY, muted ? '1' : '0');
    } catch {
        // The session preference still applies when storage is unavailable.
    }
    notify();
}

export function useIdleSound(): { muted: boolean; toggle: () => void } {
    return { muted: useSyncExternalStore(subscribe, getSnapshot, () => true), toggle };
}

export function resetIdleSoundForTests(): void {
    if (listening && typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
    listening = false;
    muted = undefined;
}
