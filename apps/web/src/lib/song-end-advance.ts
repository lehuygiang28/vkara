import { useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { pendingAutoPlayCandidate, type Room } from '@vkara/room';
import { isVideoLive } from '@vkara/tiktok';

import { ensureConnectedAndSend } from '@/lib/ensure-ws-send';
import { useCountdownStore } from '@/store/countdownTimersStore';
import { useYouTubeStore } from '@/store/youtubeStore';

const AUTOPLAY_GRACE_MS = 5000;

function songWithoutNextUp(
    room: Pick<Room, 'playingNow' | 'videoQueue' | 'autoPlayNext' | 'autoPlayCandidate'> | null,
) {
    if (!room?.playingNow || room.videoQueue[0] || pendingAutoPlayCandidate(room)) return;
    if (!isVideoLive({ video: room.playingNow })) return room.playingNow.id;
}

export function useSongEndOnEmptyQueue() {
    const shouldShowTimer = useCountdownStore((s) => s.shouldShowTimer);
    const { roomId, songId, playbackEpoch, autoPlayNext } = useYouTubeStore(
        useShallow(({ room }) => ({
            roomId: room?.id,
            songId: songWithoutNextUp(room),
            playbackEpoch: room?.playbackEpoch ?? 0,
            autoPlayNext: room?.autoPlayNext,
        })),
    );
    const sentKeyRef = useRef<string | null>(null);

    useEffect(() => {
        if (
            !shouldShowTimer ||
            !roomId ||
            !songId ||
            !useCountdownStore.getState().shouldShowTimer
        ) {
            return;
        }
        const key = JSON.stringify([roomId, songId, playbackEpoch]);
        if (sentKeyRef.current === key) return;

        function finish() {
            const { room } = useYouTubeStore.getState();
            if (
                sentKeyRef.current === key ||
                !useCountdownStore.getState().shouldShowTimer ||
                room?.id !== roomId ||
                (room?.playbackEpoch ?? 0) !== playbackEpoch ||
                room?.autoPlayNext !== autoPlayNext ||
                songWithoutNextUp(room) !== songId
            ) {
                return;
            }
            sentKeyRef.current = key;
            ensureConnectedAndSend({ type: 'videoFinished' });
        }

        if (autoPlayNext) {
            const timer = setTimeout(finish, AUTOPLAY_GRACE_MS);
            return () => clearTimeout(timer);
        }
        finish();
    }, [shouldShowTimer, roomId, songId, playbackEpoch, autoPlayNext]);
}
