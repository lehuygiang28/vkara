'use client';

import dynamic from 'next/dynamic';
import { memo, useCallback } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { pendingAutoPlayCandidate } from '@vkara/room';

import { usePlayerAction } from '@/hooks/use-player-action';
import { ensureConnectedAndSend } from '@/lib/ensure-ws-send';
import { useCountdownStore } from '@/store/countdownTimersStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const TvNextUpOverlay = dynamic(
    () => import('./tv-next-up-overlay').then((m) => m.TvNextUpOverlay),
    { ssr: false },
);

function TvNextUpGateInner() {
    const shouldShowTimer = useCountdownStore((s) => s.shouldShowTimer);
    const { handleReplayVideo } = usePlayerAction();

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
        dismissNextUp();
        if (currentRoom?.playingNow) {
            ensureConnectedAndSend({ type: 'videoFinished' });
        }
    }, [dismissNextUp]);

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
