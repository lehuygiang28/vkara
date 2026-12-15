import { randomUUID } from 'node:crypto';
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
import type { StoredRoom } from '@/modules/room/guest-resume';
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
import { redis } from '@/redis';
import { isVideoAlreadyInRoom, mutateRoom, requireRoom } from '@/utils/room-store';
import { cleanUpRoomField } from '@/utils/common';
import { createContextLogger } from '@/utils/logger';

const logger = createContextLogger('RoomCommands');
const MAX_ADVANCE_ATTEMPTS = 12;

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

    const advancePromise = advancePlayback(roomId, options.archiveCurrent ?? true);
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

function advanceIdentity(room: StoredRoom) {
    return room.guestSession
        ? room.guestSession.instanceId
        : room.playbackCommandLedger?.legacyOccurrenceId;
}

async function advancePlayback(roomId: string, archiveCurrent: boolean) {
    let pending = await mutateRoom(roomId, (room) => {
        if (room.guestSession || (!room.playingNow && !room.videoQueue.length)) return false;
        // Legacy rooms have no instance ID. Pin the occurrence before any embed checks.
        const ledger = (room.playbackCommandLedger ??= { senders: {}, legacyReplayIds: [] });
        if (ledger.legacyOccurrenceId) return false;
        ledger.legacyOccurrenceId = randomUUID();
    });
    const instanceId = advanceIdentity(pending);
    if (!instanceId || (!pending.playingNow && !pending.videoQueue.length)) return;
    const playbackEpoch = pending.playbackEpoch ?? 0;
    const revision = pending.latestPlaybackCommand?.revision ?? 0;
    const finishedVideoId = pending.playingNow?.id ?? null;

    for (let attempt = 0; attempt < MAX_ADVANCE_ATTEMPTS; attempt++) {
        const snapshotQueue = pending.videoQueue;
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
            : autoPlayVideoToPromote(pending, finishedVideoId);
        const autoPlayEmbeddable =
            snapshotCandidate !== null &&
            (await checkEmbeddable(redis, snapshotCandidate.id).catch(() => false));

        const consumed = snapshotQueue.slice(0, snapshotQueue.length - remainingQueue.length);
        let retry = false;
        let advanced = false;
        const room = await mutateRoom(roomId, (room) => {
            advanced = false;
            if (
                advanceIdentity(room) !== instanceId ||
                (room.playbackEpoch ?? 0) !== playbackEpoch ||
                (room.latestPlaybackCommand?.revision ?? 0) !== revision ||
                (room.playingNow?.id ?? null) !== finishedVideoId
            ) {
                return false;
            }

            // Only the checked prefix can be consumed. The live tail belongs to the room.
            retry =
                consumed.some((item, index) => {
                    const live = room.videoQueue[index];
                    return (
                        !live || item.id !== live.id || isTikTokVideo(item) !== isTikTokVideo(live)
                    );
                }) ||
                (!nextPlayable && room.videoQueue.length !== consumed.length);
            if (retry) return false;
            advanced = true;

            if (archiveCurrent && room.playingNow?.id) {
                room.historyQueue = [
                    room.playingNow,
                    ...room.historyQueue.filter((v) => v.id !== room.playingNow!.id),
                ];
            }

            const selected = nextPlayable ? room.videoQueue[consumed.length - 1] : null;
            room.videoQueue = room.videoQueue.slice(consumed.length);
            const promoted = autoPlayVideoToPromote(room, finishedVideoId);
            const autoplay =
                autoPlayEmbeddable && promoted?.id === snapshotCandidate?.id ? promoted : null;
            const next = selected ?? autoplay;
            room.playingNow = next;
            room.isPlaying = next !== null;
            room.currentTime = 0;
            resetPlaybackOccurrence(room);
            markCaptionTracksPending(room, next?.id ?? null);

            reconcileAutoPlay(room);
        });

        if (retry) {
            pending = room;
            continue;
        }
        if (!advanced) return;
        lastPlaybackBroadcastByRoom.delete(roomId);
        broadcastRoomState(roomId, room);
        return;
    }
    throw new RoomError(ErrorCode.INTERNAL_ERROR, 'Room queue changed repeatedly, please retry');
}

async function loadAfterAdvance(roomId: string): Promise<Room | null> {
    try {
        return await requireRoom(roomId);
    } catch {
        return null;
    }
}
