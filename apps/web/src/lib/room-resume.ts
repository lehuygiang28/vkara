export type RoomResume = { participantId: string; token: string; owner: boolean };

const prefix = 'vkara-room-resume:';
const fallback = new Map<string, RoomResume>();

export function readRoomResume(roomId: string): RoomResume | undefined {
    const memory = fallback.get(roomId);
    if (memory) return memory;
    try {
        const raw = window.localStorage.getItem(prefix + roomId);
        if (!raw) return undefined;
        let entry: Partial<RoomResume> | null = null;
        try {
            entry = JSON.parse(raw) as Partial<RoomResume> | null;
        } catch {
            // Remove unreadable entries below.
        }
        if (
            entry &&
            typeof entry.participantId === 'string' &&
            typeof entry.token === 'string' &&
            typeof entry.owner === 'boolean'
        ) {
            return { participantId: entry.participantId, token: entry.token, owner: entry.owner };
        }
        window.localStorage.removeItem(prefix + roomId);
    } catch {
        // Storage may be unavailable.
    }
}

export function saveRoomResume(roomId: string, entry: RoomResume): void {
    try {
        window.localStorage.setItem(prefix + roomId, JSON.stringify(entry));
        fallback.delete(roomId);
    } catch {
        fallback.set(roomId, entry);
    }
}

export function forgetRoomResume(roomId: string, expected: RoomResume): void {
    if (readRoomResume(roomId)?.token !== expected.token) return;
    if (fallback.delete(roomId)) return;
    try {
        window.localStorage.removeItem(prefix + roomId);
    } catch {
        // Storage may be disabled on a TV webview.
    }
}
