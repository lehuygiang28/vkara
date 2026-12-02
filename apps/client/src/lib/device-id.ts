const DEVICE_ID_KEY = 'vkara_device_id';
const DEVICE_SECRET_KEY = 'vkara_device_secret';

function browser(): boolean {
    return typeof window !== 'undefined';
}

export function getOrCreateDeviceId(): string | null {
    if (!browser()) return null;
    try {
        return window.localStorage.getItem(DEVICE_ID_KEY);
    } catch {
        return null;
    }
}

export function getDeviceSecret(): string | null {
    if (!browser()) return null;
    try {
        return window.localStorage.getItem(DEVICE_SECRET_KEY);
    } catch {
        return null;
    }
}

export function saveDeviceCredential(deviceId: string, secret: string): void {
    if (!browser()) return;
    try {
        window.localStorage.setItem(DEVICE_ID_KEY, deviceId);
        window.localStorage.setItem(DEVICE_SECRET_KEY, secret);
    } catch {
        /* storage unavailable */
    }
}
