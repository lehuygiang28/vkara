import { useCallback, useSyncExternalStore } from 'react';

export const IDLE_SOUND_STORAGE_KEY = 'vkara:idleBgMuted';

type IdleSoundChoice = 'muted' | 'unmuted' | null;

let choice: IdleSoundChoice | undefined;
let listening = false;
const subscribers = new Set<() => void>();

function parseChoice(value: string | null): IdleSoundChoice {
    return value === '1' ? 'muted' : value === '0' ? 'unmuted' : null;
}

export function readIdleSoundChoice(): IdleSoundChoice {
    if (typeof window === 'undefined') return null;
    try {
        return parseChoice(localStorage.getItem(IDLE_SOUND_STORAGE_KEY));
    } catch {
        return null;
    }
}

function getSnapshot(): IdleSoundChoice {
    if (choice === undefined) choice = readIdleSoundChoice();
    return choice;
}

function notify() {
    for (const subscriber of subscribers) subscriber();
}

function onStorage(event: StorageEvent) {
    if (event.key !== IDLE_SOUND_STORAGE_KEY) return;
    choice = parseChoice(event.newValue);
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

function resolveMuted(saved: IdleSoundChoice, roomDefaultMuted: boolean): boolean {
    return saved === null ? roomDefaultMuted : saved === 'muted';
}

export function useIdleSound(roomDefaultMuted = true): { muted: boolean; toggle: () => void } {
    const saved = useSyncExternalStore<IdleSoundChoice>(subscribe, getSnapshot, () => 'muted');
    const toggle = useCallback(() => {
        if (typeof window === 'undefined') return;
        choice = resolveMuted(getSnapshot(), roomDefaultMuted) ? 'unmuted' : 'muted';
        try {
            localStorage.setItem(IDLE_SOUND_STORAGE_KEY, choice === 'muted' ? '1' : '0');
        } catch {
            // Keep the new choice for this session when storage is unavailable.
        }
        notify();
    }, [roomDefaultMuted]);
    return { muted: resolveMuted(saved, roomDefaultMuted), toggle };
}

export function resetIdleSoundForTests(): void {
    if (listening && typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
    listening = false;
    choice = undefined;
}
