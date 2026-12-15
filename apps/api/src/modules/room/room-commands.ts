import { isTikTokVideo } from '@vkara/tiktok';
import type { YouTubeVideo } from '@vkara/youtube';
import {
    acceptAutoPlayCandidate,
    autoPlayVideoToPromote,
    ErrorCode,
    reconcileAutoPlay,
    RoomError,
    type Room,
} from '@vkara/room';

import { publishToRoom } from '@/modules/room/room-broadcast';
import {
    advanceInFlightByRoom,
    lastPlaybackBroadcastByRoom,
    markCaptionTracksPending,
    replayCurrentTrack,
    resetPlaybackOccurrence,
} from '@/modules/room/room-playback-state';
import { resolveNextEmbeddableFromQueue } from '@/modules/youtube/resolve-embeddable-queue';
import {
    checkEmbeddable,
    filterYouTubeVideosByEmbeddability,
} from '@/modules/youtube/resolve-embed-playability';
import { mergeQueueAfterAdvance } from '@/modules/room/merge-queue-after-advance';
import { redis } from '@/redis';
import { isVideoAlreadyInRoom, mutateRoom, requireRoom } from '@/utils/room-store';
import { cleanUpRoomField } from '@/utils/common';
import { createContextLogger } from '@/utils/logger';

const logger = createContextLogger('RoomCommands');

function broadcastRoomState(roomId: string, room: Room): void {
    publishToRoom(roomId, { type: 'roomUpdate', room: cleanUpRoomField(room) });
}

export async function addVideoToRoom(roomId: string, video: YouTubeVideo): Promise<Room> {
    if (!video?.id) {
        throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid video data');
    }

    try {
        if (!isTikTokVideo(video) && !(await checkEmbeddable(redis, video.id))) {
            throw new RoomError(ErrorCode.VIDEO_NOT_EMBEDDABLE, 'Video is not embeddable');
        }

        const room = await mutateRoom(roomId, (room) => {
            if (isVideoAlreadyInRoom(room, video.id)) {
                throw new RoomError(ErrorCode.ALREADY_IN_QUEUE);
            }

            if (!room.playingNow && room.videoQueue.length <= 0) {
                room.playingNow = video;
                room.isPlaying = true;
                room.currentTime = 0;
                resetPlaybackOccurrence(room);
                markCaptionTracksPending(room, video.id);
                lastPlaybackBroadcastByRoom.delete(roomId);
            } else {
                room.videoQueue = [...room.videoQueue, video];
            }
            reconcileAutoPlay(room);
        });

        broadcastRoomState(roomId, room);
        return room;
    } catch (error) {
        if (error instanceof RoomError) throw error;
        logger.error('Failed to add video', { videoId: video.id, error });
        throw new RoomError(ErrorCode.INTERNAL_ERROR, 'Failed to add video');
    }
}

export async function addVideosToRoom(roomId: string, videos: YouTubeVideo[]): Promise<Room> {
    if (videos.length === 0) {
        throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid video data');
    }

    const embeddable = await filterYouTubeVideosByEmbeddability(
        redis,
        videos.filter((video) => !isTikTokVideo(video)),
    );
    const allowed = new Set<string>([
        ...videos.filter((video) => isTikTokVideo(video)).map((video) => video.id),
        ...embeddable.map((video) => video.id),
    ]);
    const ordered: YouTubeVideo[] = [];
    const seen = new Set<string>();
    for (const video of videos) {
        if (!video.id || seen.has(video.id) || !allowed.has(video.id)) {
            continue;
        }
        seen.add(video.id);
        ordered.push(video);
    }

    if (ordered.length === 0) {
        throw new RoomError(ErrorCode.VIDEO_NOT_FOUND, 'No embeddable videos found in this list.');
    }

    const room = await mutateRoom(roomId, (room) => {
        const existing = new Set<string>([
            ...room.videoQueue.map((item) => item.id),
            ...(room.playingNow?.id ? [room.playingNow.id] : []),
        ]);
        const fresh = ordered.filter((video) => !existing.has(video.id));
        if (fresh.length === 0) {
            throw new RoomError(ErrorCode.ALREADY_IN_QUEUE);
        }

        if (!room.playingNow && room.videoQueue.length === 0) {
            const [first, ...rest] = fresh;
            if (!first) {
                throw new RoomError(
                    ErrorCode.VIDEO_NOT_FOUND,
                    'No embeddable videos found in this list.',
                );
            }
            room.playingNow = first;
            room.isPlaying = true;
            room.currentTime = 0;
            resetPlaybackOccurrence(room);
            markCaptionTracksPending(room, first.id);
            lastPlaybackBroadcastByRoom.delete(roomId);
            room.videoQueue = rest;
            reconcileAutoPlay(room);
            return;
        }

        room.videoQueue = [...room.videoQueue, ...fresh];
        reconcileAutoPlay(room);
    });

    broadcastRoomState(roomId, room);
    return room;
}

export async function playVideoNowInRoom(roomId: string, video: YouTubeVideo): Promise<Room> {
    if (!isTikTokVideo(video) && !(await checkEmbeddable(redis, video.id))) {
        throw new RoomError(ErrorCode.VIDEO_NOT_EMBEDDABLE, 'Video is not embeddable');
    }

    let restartedSameVideo = false;
    const room = await mutateRoom(roomId, (room) => {
        restartedSameVideo = room.playingNow?.id === video.id;
        if (restartedSameVideo) {
            replayCurrentTrack(room);
            lastPlaybackBroadcastByRoom.delete(roomId);
            return;
        }

        room.historyQueue = room.historyQueue.filter((v) => v.id !== video.id);
        room.videoQueue = room.videoQueue.filter((v) => v.id !== video.id);

        if (room.playingNow?.id) {
            room.historyQueue = [
                room.playingNow,
                ...room.historyQueue.filter((v) => v.id !== room.playingNow!.id),
            ];
        }

        room.playingNow = video;
        room.isPlaying = true;
        room.currentTime = 0;
        resetPlaybackOccurrence(room);
        markCaptionTracksPending(room, video.id);
        lastPlaybackBroadcastByRoom.delete(roomId);
        reconcileAutoPlay(room);
    });

    broadcastRoomState(roomId, room);
    if (restartedSameVideo) {
        publishToRoom(roomId, { type: 'replay', command: room.latestPlaybackCommand ?? undefined });
    }
    return room;
}

export async function setAutoPlayCandidateInRoom(
    roomId: string,
    video: YouTubeVideo,
    forVideoId: string,
): Promise<Room | null> {
    if (!video?.id || !(await checkEmbeddable(redis, video.id))) {
        return null;
    }

    let accepted = false;
    const room = await mutateRoom(roomId, (room) => {
        accepted = acceptAutoPlayCandidate(room, video, forVideoId);
    });

    if (!accepted) {
        return null;
    }

    broadcastRoomState(roomId, room);
    return room;
}

export async function nextVideoInRoom(
    roomId: string,
    options: { archiveCurrent?: boolean } = {},
): Promise<Room | null> {
    const inFlight = advanceInFlightByRoom.get(roomId);
    if (inFlight) {
        await inFlight;
        return loadAfterAdvance(roomId);
    }

    const archiveCurrent = options.archiveCurrent ?? true;
    const advancePromise = (async () => {
        const snapshot = await requireRoom(roomId);

        if (!snapshot.playingNow && snapshot.videoQueue.length === 0) {
            return;
        }

        const snapshotQueue = snapshot.videoQueue;
        const snapshotIds = new Set(snapshotQueue.map((item) => item.id));
        const instanceId = snapshot.guestSession?.instanceId;
        const playbackEpoch = snapshot.playbackEpoch ?? 0;
        const finishedVideoId = snapshot.playingNow?.id ?? null;
        let { video: nextPlayable, remainingQueue } = await resolveNextEmbeddableFromQueue(
            redis,
            snapshotQueue,
        );
        while (!nextPlayable && remainingQueue.length > 0) {
            const continued = await resolveNextEmbeddableFromQueue(redis, remainingQueue);
            nextPlayable = continued.video;
            remainingQueue = continued.remainingQueue;
        }
        const snapshotCandidate = nextPlayable
            ? null
            : autoPlayVideoToPromote(snapshot, finishedVideoId);
        const autoPlayEmbeddable =
            snapshotCandidate !== null &&
            (await checkEmbeddable(redis, snapshotCandidate.id).catch(() => false));

        let advanced = false;
        const room = await mutateRoom(roomId, (room) => {
            advanced =
                room.guestSession?.instanceId === instanceId &&
                (room.playbackEpoch ?? 0) === playbackEpoch;
            if (!advanced) return false;

            if (archiveCurrent && room.playingNow?.id) {
                room.historyQueue = [
                    room.playingNow,
                    ...room.historyQueue.filter((v) => v.id !== room.playingNow!.id),
                ];
            }

            room.videoQueue = mergeQueueAfterAdvance(
                snapshotQueue,
                remainingQueue,
                room.videoQueue,
            );

            const promoted = autoPlayVideoToPromote(room, finishedVideoId);
            const autoplay =
                autoPlayEmbeddable && promoted?.id === snapshotCandidate?.id ? promoted : null;
            let next = nextPlayable ?? autoplay;
            if (!next && remainingQueue.length === 0) {
                const queuedDuringResolve = room.videoQueue.find(
                    (item) => !snapshotIds.has(item.id),
                );
                if (queuedDuringResolve) {
                    next = queuedDuringResolve;
                    room.videoQueue = room.videoQueue.filter(
                        (item) => item.id !== queuedDuringResolve.id,
                    );
                }
            }
            if (next) {
                room.playingNow = next;
                room.isPlaying = true;
                room.currentTime = 0;
                resetPlaybackOccurrence(room);
                markCaptionTracksPending(room, next.id);
            } else {
                room.playingNow = null;
                room.isPlaying = false;
                room.currentTime = 0;
                resetPlaybackOccurrence(room);
                markCaptionTracksPending(room, null);
            }

            reconcileAutoPlay(room);
        });

        if (!advanced) return;
        lastPlaybackBroadcastByRoom.delete(roomId);
        broadcastRoomState(roomId, room);
    })();

    advanceInFlightByRoom.set(roomId, advancePromise);
    try {
        await advancePromise;
    } finally {
        if (advanceInFlightByRoom.get(roomId) === advancePromise) {
            advanceInFlightByRoom.delete(roomId);
        }
    }

    return loadAfterAdvance(roomId);
}

async function loadAfterAdvance(roomId: string): Promise<Room | null> {
    try {
        return await requireRoom(roomId);
    } catch {
        return null;
    }
}
