// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useRemoteVolumeSlider } from '@/hooks/use-remote-volume-slider';
import { useScrubberValue } from '@/hooks/use-scrubber-value';
import { resetVolumeRemoteSyncForTests, shouldApplyRemoteVolumeChange } from '@/lib/remote-gesture-sync';
import { useYouTubeStore } from '@/store/youtubeStore';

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
