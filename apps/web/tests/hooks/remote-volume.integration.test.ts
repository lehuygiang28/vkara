// @vitest-environment happy-dom
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useRemoteVolumeSlider } from '@/hooks/use-remote-volume-slider';
import { useScrubberValue } from '@/hooks/use-scrubber-value';
import { resetVolumeRemoteSyncForTests, shouldApplyRemoteVolumeChange } from '@/lib/remote-gesture-sync';
import { useYouTubeStore } from '@/store/youtubeStore';
import { VolumeScrubber } from '@/components/pages/youtube/VolumeScrubber';

function mount<T>(useValue: () => T) {
    const root = createRoot(document.createElement('div'));
    let current: T;
    function Probe() {
        current = useValue();
        return null;
    }
    act(() => root.render(createElement(Probe)));
    return { get value() { return current; }, unmount: () => act(() => root.unmount()) };
}

it('previews a drag, commits once and rejects a stale room echo until acknowledgement', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const { volume, setVolume } = useYouTubeStore.getState();
    setVolume(30);
    const commit = vi.fn(setVolume);
    const slider = mount(() => useRemoteVolumeSlider({
        volume: useYouTubeStore(s => s.volume), commitVolumeToRoomAction: commit,
    }));
    try {
        act(() => {
            slider.value.sliderHandlers.onPointerDown();
            slider.value.sliderHandlers.onValueChange([110]);
            slider.value.sliderHandlers.onPointerDown();
        });
        expect(slider.value.shownVolume).toBe(100);
        expect(useYouTubeStore.getState().volume).toBe(30);
        expect(shouldApplyRemoteVolumeChange(50)).toBe(false);
        act(() => {
            slider.value.sliderHandlers.onPointerUp();
            slider.value.sliderHandlers.onValueCommit([100]);
        });
        expect(commit.mock.calls).toEqual([[100]]);
        expect(slider.value.isAdjustingVolume).toBe(false);
        expect(shouldApplyRemoteVolumeChange(30)).toBe(false);
        expect(shouldApplyRemoteVolumeChange(100)).toBe(true);
        expect(shouldApplyRemoteVolumeChange(30)).toBe(true);
    } finally {
        slider.unmount();
        resetVolumeRemoteSyncForTests();
        setVolume(volume);
        vi.unstubAllGlobals();
    }
});

it('does not send an older queued preview after the final keyboard commit', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    const sync = vi.fn();
    const commit = vi.fn();
    const slider = mount(() => useScrubberValue({ value: 10, debounceMs: 50, onSyncAction: sync, onCommitAction: commit }));
    try {
        act(() => {
            slider.value.handlers.onValueChange([15]);
            slider.value.handlers.onValueChange([20]);
            slider.value.handlers.onValueCommit([25]);
            vi.advanceTimersByTime(100);
        });
        expect(sync.mock.calls).toEqual([[15]]);
        expect(commit.mock.calls).toEqual([[25]]);
    } finally {
        slider.unmount();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    }
});

it('displays clamped volume and ends a cancelled pointer gesture without committing', () => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    const root = createRoot(container);
    const handlers = {
        onPointerDown: vi.fn(), onPointerUp: vi.fn(),
        onPointerCancel: vi.fn(),
        onValueChange: vi.fn(), onValueCommit: vi.fn(),
    };
    function render(shownVolume: number, isAdjusting: boolean, disabled = false) {
        act(() => root.render(createElement(VolumeScrubber, {
            shownVolume, isAdjusting, disabled, ariaLabel: 'Volume', handlers, showDragValue: true,
        })));
    }
    try {
        render(120, true);
        const slider = container.querySelector('[aria-label=Volume]');
        const track = slider?.parentElement;
        if (!track || !slider) throw new Error('Expected a volume control');
        expect(slider.getAttribute('aria-valuetext')).toBe('100%');
        expect(container.textContent).toContain('100');
        act(() => track.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
        act(() => track.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })));
        expect(handlers.onPointerDown).toHaveBeenCalledOnce();
        expect(handlers.onPointerUp).toHaveBeenCalledOnce();
        expect(handlers.onValueCommit).not.toHaveBeenCalled();

        render(-4, false, true);
        expect(slider.getAttribute('aria-valuetext')).toBe('0%');
        expect(container.textContent).not.toContain('100');
        act(() => track.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
        expect(handlers.onPointerDown).toHaveBeenCalledOnce();
    } finally {
        act(() => root.unmount());
        vi.unstubAllGlobals();
    }
});
