import { load } from '@/lib/load';
import { memo, useCallback } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { pendingAutoPlayCandidate } from '@vkara/room';
import { getOrCreateDeviceId } from '@/lib/device-id';
import { actorMayControlPlayback } from '@/lib/playback-authority';

import { applyPlaybackSeek } from '@/lib/active-playback';
import { ensureConnectedAndSend } from '@/lib/ensure-ws-send';
import { markServerPlaybackCommand, markUserSeekTarget } from '@/lib/youtube-playback-sync';
import { useCountdownStore } from '@/store/countdownTimersStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const TvNextUpOverlay = load(() =>
    import('./tv-next-up-overlay').then((m) => m.TvNextUpOverlay),
);

function TvNextUpGateInner() {
    const shouldShowTimer = useCountdownStore((s) => s.shouldShowTimer);

    const { playingNowId, nextQueuedVideo } = useYouTubeStore(
        useShallow((s) => ({
            playingNowId: s.room?.playingNow?.id ?? null,
            nextQueuedVideo: s.room?.videoQueue?.[0] ?? pendingAutoPlayCandidate(s.room),
        })),
    );

    const showOverlay = Boolean(playingNowId && shouldShowTimer && nextQueuedVideo);

    const dismissNextUp = useCallback(() => {
        useCountdownStore.getState().cancelCountdown();
    }, []);

    const handleVideoFinished = useCallback(() => {
        const currentRoom = useYouTubeStore.getState().room;
        if (!currentRoom?.playingNow) {
            dismissNextUp();
            return;
        }
        if (!actorMayControlPlayback(currentRoom, getOrCreateDeviceId())) {
            dismissNextUp();
            return;
        }
        ensureConnectedAndSend({ type: 'videoFinished', videoId: currentRoom.playingNow.id });
    }, [dismissNextUp]);

    const handleReplayVideo = useCallback(() => {
        const currentRoom = useYouTubeStore.getState().room;
        if (!actorMayControlPlayback(currentRoom, getOrCreateDeviceId())) return;
        const previous = currentRoom?.currentTime ?? 0;
        markUserSeekTarget(0, previous);
        useYouTubeStore.setState((state) => ({
            room: state.room ? { ...state.room, currentTime: 0, isPlaying: true } : null,
        }));
        const { player, room } = useYouTubeStore.getState();
        applyPlaybackSeek({
            video: room?.playingNow,
            youtubePlayer: player,
            seconds: 0,
        });
        markServerPlaybackCommand();
        ensureConnectedAndSend({ type: 'replay' });
    }, []);

    const handleNextUpReplay = useCallback(() => {
        dismissNextUp();
        handleReplayVideo();
    }, [dismissNextUp, handleReplayVideo]);

    if (!showOverlay || !nextQueuedVideo) {
        return null;
    }

    return (
        <TvNextUpOverlay
            nextVideo={nextQueuedVideo}
            onPlayNextAction={handleVideoFinished}
            onReplayAction={handleNextUpReplay}
            onCountdownCompleteAction={handleVideoFinished}
        />
    );
}

export const TvNextUpGate = memo(TvNextUpGateInner);
