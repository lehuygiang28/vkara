import { useSyncExternalStore } from 'react';

import type { CaptionTrack, YouTubeVideo } from '@vkara/youtube';
import { pendingAutoPlayCandidate } from '@vkara/room';

import { useYouTubeStore } from '@/store/youtubeStore';
import {
    sameCaptionTracks,
    sameParticipants,
    samePlayingVideo,
    sameRoomView,
    sameVideoIds,
} from '@/store/room-view';

type YoutubeState = ReturnType<typeof useYouTubeStore.getState>;
type RoomSnapshot = YoutubeState['room'];

function createStable<T>(
    select: (state: YoutubeState) => T,
    equal: (left: T, right: T) => boolean,
) {
    let snapshot = select(useYouTubeStore.getState());
    const read = () => {
        const next = select(useYouTubeStore.getState());
        if (!equal(snapshot, next)) snapshot = next;
        return snapshot;
    };
    return {
        subscribe(onChange: () => void) {
            return useYouTubeStore.subscribe((state) => {
                const next = select(state);
                if (equal(snapshot, next)) return;
                snapshot = next;
                onChange();
            });
        },
        getSnapshot: read,
    };
}

const roomStore = createStable((state) => state.room, sameRoomView);
const playingStore = createStable((state) => state.room?.playingNow, samePlayingVideo);
const historyStore = createStable(
    (state) => state.room?.historyQueue,
    (left, right) => sameVideoIds(left, right),
);
const captionStore = createStable(
    (state) => state.room?.captionTracks,
    (left, right) => sameCaptionTracks(left, right),
);
const participantsStore = createStable((state) => state.room?.participants, sameParticipants);
const nextUpStore = createStable(
    (state) => state.room?.videoQueue[0] ?? pendingAutoPlayCandidate(state.room) ?? undefined,
    samePlayingVideo,
);

function useStable<T>(store: {
    subscribe: (onChange: () => void) => () => void;
    getSnapshot: () => T;
}): T {
    return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

/** Room fields the screen draws. A playback-second update does not produce a new snapshot. */
export function useStableRoom(): RoomSnapshot {
    return useStable(roomStore);
}

export function useStablePlayingNow(): YouTubeVideo | null | undefined {
    return useStable(playingStore);
}

export function useStableHistoryQueue(): YouTubeVideo[] | undefined {
    return useStable(historyStore);
}

export function useStableCaptionTracks(): CaptionTrack[] | undefined {
    return useStable(captionStore);
}

export function useStableNextUp(): YouTubeVideo | null | undefined {
    return useStable(nextUpStore);
}

export function useStableParticipants() {
    return useStable(participantsStore);
}
