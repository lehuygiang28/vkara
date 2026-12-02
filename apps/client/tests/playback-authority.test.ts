import { describe, expect, it } from 'vitest';

import { actorMayControlPlayback, mayControlPlayback } from '../src/lib/playback-authority';

describe('mayControlPlayback', () => {
    it('lets the device that is about to open a room control playback', () => {
        expect(mayControlPlayback({ inRoom: false, role: undefined })).toBe(true);
    });

    it('lets a host and a promoted co-host control playback', () => {
        expect(mayControlPlayback({ inRoom: true, role: 'host' })).toBe(true);
    });

    it('refuses a member so they cannot pause, skip, or seek', () => {
        expect(mayControlPlayback({ inRoom: true, role: 'member' })).toBe(false);
        expect(mayControlPlayback({ inRoom: true, role: undefined })).toBe(false);
        expect(
            actorMayControlPlayback(
                { id: '1234', participants: { guest: { role: 'member' } } },
                'guest',
            ),
        ).toBe(false);
        expect(
            actorMayControlPlayback(
                { id: '1234', participants: { cohost: { role: 'host' } } },
                'cohost',
            ),
        ).toBe(true);
    });
});
