import { getTikTokPhotoMaxIndex } from '@vkara/tiktok';
import { randomUUID } from 'node:crypto';
import type { PlaybackCommand, PlaybackTimeSyncState, Room } from '@vkara/room';

/** Throttles currentTime WS spam per room. */
export const lastPlaybackBroadcastByRoom = new Map<string, PlaybackTimeSyncState>();

/** Coalesces concurrent advance/skip requests per room. */
export const advanceInFlightByRoom = new Map<string, Promise<void>>();

export function markCaptionTracksPending(room: Room, videoId: string | null): void {
    room.captionTracks = [];
    room.captionTracksVideoId = videoId;
}

export function resetPlaybackOccurrence(room: Room): void {
    room.playbackEpoch = (room.playbackEpoch ?? 0) + 1;
    room.latestPlaybackCommand = null;
    resetTikTokPhotoState(room);
}

function resetTikTokPhotoState(room: Room): void {
    room.tiktokPhotoIndex = 0;
    room.tiktokPhotoMaxIndex = getTikTokPhotoMaxIndex({ video: room.playingNow, roomMaxIndex: 0 });
}

export function replayCurrentTrack(room: Room, commandId?: string): void {
    room.currentTime = 0;
    room.isPlaying = true;
    resetTikTokPhotoState(room);
    recordPlaybackCommand(room, 'replay', 0, commandId);
}

export function recordPlaybackCommand(
    room: Room,
    kind: PlaybackCommand['kind'],
    currentTime: number,
    commandId: string = randomUUID(),
): void {
    if (!room.playingNow) return;
    room.playbackEpoch ??= 0;
    room.latestPlaybackCommand = {
        kind,
        commandId,
        roomId: room.id,
        videoId: room.playingNow.id,
        playbackEpoch: room.playbackEpoch,
        revision: (room.latestPlaybackCommand?.revision ?? 0) + 1,
        currentTime,
    };
}
