import { afterEach, describe, expect, it, vi } from 'vitest';

import { normalizePersistedRoom } from '../src/persisted-room';

describe('normalizePersistedRoom invalid / hostile blobs', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('returns null without throwing for garbage roots', () => {
        expect(normalizePersistedRoom(null)).toBeNull();
        expect(normalizePersistedRoom(undefined)).toBeNull();
        expect(normalizePersistedRoom(42 as never)).toBeNull();
        expect(normalizePersistedRoom([] as never)).toBeNull();
    });

    it('does not throw on prototype-style keys', () => {
        const blob = Object.create(null) as Record<string, unknown>;
        blob.id = '5678';
        blob.__proto__ = { polluted: true };

        expect(() => normalizePersistedRoom(blob as never)).not.toThrow();
        expect(normalizePersistedRoom(blob as never)?.id).toBe('5678');
    });

    it('restores a legacy participant with defaults and ignores unreadable records', () => {
        const now = 1_700_000_000_000;
        vi.spyOn(Date, 'now').mockReturnValue(now);
        const blob = JSON.parse(`{
            "id": "5678",
            "participants": {
                "legacy": {"deviceId": "phone", "role": "guest", "connectionIds": "obsolete"},
                "offline": null,
                "unreadable": 1,
                "missingDevice": {"displayName": "Nameless"}
            }
        }`);
        expect(normalizePersistedRoom(blob)?.participants).toEqual({
            legacy: {
                deviceId: 'phone',
                displayName: 'phone',
                role: 'member',
                joinedAt: now,
                lastSeen: now,
                connectionIds: [],
                isTvConnection: false,
                isAgent: false,
            },
        });
    });
});
