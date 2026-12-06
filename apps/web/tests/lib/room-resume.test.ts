import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetRoomResume, readRoomResume, saveRoomResume } from '@/lib/room-resume';

describe('room resume storage', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('isolates rooms and does not erase a newer credential', () => {
        const first = { participantId: 'first', token: 'secret', owner: true };
        const second = { participantId: 'second', token: 'replacement', owner: false };
        saveRoomResume('1234', first);
        expect(readRoomResume('1234')).toEqual(first);
        expect(readRoomResume('4321')).toBeUndefined();
        saveRoomResume('1234', second);
        forgetRoomResume('1234', first);
        expect(readRoomResume('1234')).toEqual(second);
        forgetRoomResume('1234', second);
        expect(readRoomResume('1234')).toBeUndefined();
    });

    it('uses browser storage, clears malformed entries and removes a matching credential', () => {
        const entries = new Map<string, string>();
        const storage = {
            getItem: (key: string) => entries.get(key) ?? null,
            setItem: (key: string, value: string) => entries.set(key, value),
            removeItem: (key: string) => entries.delete(key),
        };
        vi.stubGlobal('window', { localStorage: storage });
        const room = '5678';
        const key = `vkara-room-resume:${room}`;
        expect(readRoomResume(room)).toBeUndefined();
        entries.set(key, '{');
        expect(readRoomResume(room)).toBeUndefined();
        expect(entries.has(key)).toBe(false);
        for (const value of [
            null,
            { participantId: 1 },
            { participantId: 'id', token: 1 },
            { participantId: 'id', token: 'token' },
        ]) {
            entries.set(key, JSON.stringify(value));
            expect(readRoomResume(room)).toBeUndefined();
            expect(entries.has(key)).toBe(false);
        }
        const entry = { participantId: 'id', token: 'token', owner: false };
        saveRoomResume(room, entry);
        expect(readRoomResume(room)).toEqual(entry);
        forgetRoomResume(room, entry);
        expect(entries.has(key)).toBe(false);
    });

    it('handles denied reads, writes and removal independently', () => {
        const entry = { participantId: 'id', token: 'token', owner: false };
        const fail = () => {
            throw new Error('storage denied');
        };
        vi.stubGlobal('window', {
            localStorage: { getItem: fail, setItem: fail, removeItem: fail },
        });
        saveRoomResume('6789', entry);
        expect(readRoomResume('6789')).toEqual(entry);
        forgetRoomResume('6789', entry);
        expect(readRoomResume('6789')).toBeUndefined();
        vi.stubGlobal('window', {
            localStorage: { getItem: () => JSON.stringify(entry), removeItem: fail },
        });
        expect(() => forgetRoomResume('6789', entry)).not.toThrow();
    });
});
