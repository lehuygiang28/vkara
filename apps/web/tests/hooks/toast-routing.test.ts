import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { toast, type ToastVariant } from '@/hooks/use-toast';
import { useActionFeedbackStore } from '@/store/action-feedback-store';

const error = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error } }));

const feedback = useActionFeedbackStore.getState;

beforeEach(() => {
    vi.useFakeTimers();
    error.mockReset();
});

afterEach(() => {
    feedback().dismiss();
    useActionFeedbackStore.setState(useActionFeedbackStore.getInitialState());
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it.each<{ variant?: ToastVariant; displayed: string; duration: number }>([
    { variant: 'success', displayed: 'success', duration: 2200 },
    { variant: 'info', displayed: 'info', duration: 2800 },
    { variant: 'warning', displayed: 'warning', duration: 5500 },
    { displayed: 'success', duration: 2600 },
])(
    'shows $displayed feedback for $duration ms without sending it to Sonner',
    ({ variant, displayed, duration }) => {
        const vibrate = vi.fn();
        vi.stubGlobal('navigator', { vibrate });
        toast({ title: 'Queued', description: 'New song', variant });
        expect(error).not.toHaveBeenCalled();
        expect(vibrate).toHaveBeenCalledExactlyOnceWith(12);
        expect(feedback()).toMatchObject({
            visible: true,
            title: 'Queued',
            description: 'New song',
            variant: displayed,
        });
        vi.advanceTimersByTime(duration - 1);
        expect(feedback().visible).toBe(true);
        vi.advanceTimersByTime(1);
        expect(feedback().visible).toBe(false);
    },
);

it('keeps description-only feedback when vibration is blocked and ignores blank feedback', () => {
    const vibrate = vi.fn(() => {
        throw new Error('Permission denied');
    });
    vi.stubGlobal('navigator', { vibrate });
    toast({ description: '' });
    expect(feedback().visible).toBe(false);
    expect(vibrate).not.toHaveBeenCalled();

    toast({ description: 'Connection restored', duration: 100 });
    expect(feedback()).toMatchObject({
        title: 'Connection restored',
        description: undefined,
        visible: true,
    });
    vi.advanceTimersByTime(100);
    expect(feedback().visible).toBe(false);
});

it('forwards errors to Sonner with deduplication, dismissal, and explicit duration', () => {
    error.mockReturnValue('room-failure');
    expect(
        toast({
            variant: 'error',
            title: 'Disconnected',
            description: 'Try again',
            id: 'room-failure',
        }),
    ).toBe('room-failure');
    expect(error).toHaveBeenLastCalledWith('Disconnected', {
        id: 'room-failure',
        description: 'Try again',
        duration: 6500,
        closeButton: true,
        dismissible: true,
    });
    toast({ variant: 'destructive', description: '', duration: 100 });
    expect(error).toHaveBeenLastCalledWith('', {
        id: undefined,
        description: undefined,
        duration: 100,
        closeButton: true,
        dismissible: true,
    });
    expect(feedback().visible).toBe(false);
});

it('counts quick repeats but starts a new burst after the repeat window or a variant change', () => {
    toast({ title: 'Still waiting', variant: 'warning' });
    vi.advanceTimersByTime(1000);
    toast({ title: 'Still waiting', variant: 'warning' });
    expect(feedback().repeatCount).toBe(2);
    vi.advanceTimersByTime(2800);
    expect(feedback().visible).toBe(true);
    toast({ title: 'Still waiting', variant: 'warning' });
    expect(feedback().repeatCount).toBe(1);
    toast({ title: 'Still waiting', variant: 'info' });
    expect(feedback().repeatCount).toBe(1);
});
