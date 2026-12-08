import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorCode, RoomError } from '@vkara/room';

import { captureMessage, captureUnexpected } from '@/sentry';

const sentry = vi.hoisted(() => ({
    isInitialized: vi.fn(),
    isEnabled: vi.fn(),
    captureException: vi.fn(),
    captureMessage: vi.fn(),
    scope: { setTag: vi.fn(), setExtras: vi.fn(), setLevel: vi.fn() },
}));
vi.mock('@sentry/elysia', () => ({
    ...sentry,
    withScope: (run: (scope: typeof sentry.scope) => string) => run(sentry.scope),
}));

beforeEach(() => {
    vi.clearAllMocks();
    sentry.isInitialized.mockReturnValue(true);
    sentry.isEnabled.mockReturnValue(true);
});

describe('captureUnexpected', () => {
    it('is a safe no-op when Sentry is not initialized', () => {
        sentry.isInitialized.mockReturnValue(false);
        expect(
            captureUnexpected(new Error('offline'), {
                tags: { area: 'test' },
            }),
        ).toBeUndefined();
        expect(captureMessage('offline')).toBeUndefined();
        expect(sentry.captureException).not.toHaveBeenCalled();
        expect(sentry.captureMessage).not.toHaveBeenCalled();
    });

    it('skips expected room errors unless explicitly requested but always captures internal failures', () => {
        const expected = new RoomError(ErrorCode.ROOM_NOT_FOUND);
        const internal = new RoomError(ErrorCode.INTERNAL_ERROR);
        sentry.captureException.mockReturnValue('issue-id');
        expect(captureUnexpected(expected)).toBeUndefined();
        expect(sentry.captureException).not.toHaveBeenCalled();
        expect(captureUnexpected(expected, { skipExpected: false })).toBe('issue-id');
        expect(
            captureUnexpected(internal, {
                tags: { area: 'room', op: 'load' },
                extras: { roomId: '1234' },
                level: 'warning',
            }),
        ).toBe('issue-id');
        expect(sentry.captureException.mock.calls).toEqual([[expected], [internal]]);
        expect(sentry.scope.setTag.mock.calls).toEqual([
            ['area', 'room'],
            ['op', 'load'],
        ]);
        expect(sentry.scope.setExtras).toHaveBeenCalledWith({ roomId: '1234' });
        expect(sentry.scope.setLevel).toHaveBeenCalledWith('warning');
    });

    it('captures searchable messages at the default or requested level with metadata', () => {
        sentry.captureMessage.mockReturnValue('message-id');
        expect(captureMessage('startup')).toBe('message-id');
        expect(
            captureMessage('check', {
                tags: { area: 'job' },
                extras: { attempt: 2 },
                level: 'warning',
            }),
        ).toBe('message-id');
        expect(sentry.captureMessage.mock.calls).toEqual([
            ['startup', 'info'],
            ['check', 'warning'],
        ]);
        expect(sentry.scope.setTag).toHaveBeenCalledWith('area', 'job');
        expect(sentry.scope.setExtras).toHaveBeenCalledWith({ attempt: 2 });
        sentry.isEnabled.mockReturnValue(false);
        expect(captureMessage('disabled')).toBeUndefined();
        expect(captureUnexpected(new Error('disabled'))).toBeUndefined();
        expect(sentry.captureMessage).toHaveBeenCalledTimes(2);
        expect(sentry.captureException).not.toHaveBeenCalled();
    });
});
