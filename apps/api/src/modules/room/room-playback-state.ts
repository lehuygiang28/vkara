import { getTikTokPhotoMaxIndex } from '@vkara/tiktok';
import { randomUUID } from 'node:crypto';
import { ErrorCode, RoomError, type PlaybackCommand, type PlaybackTimeSyncState, type Room } from '@vkara/room';
import { parsePlaybackCommandId, type ClientMessage } from '@vkara/validators/ws/client-message';
import type { StoredRoom } from './guest-resume';

const MAX_COMMAND_SENDERS = 256;
const MAX_LEGACY_REPLAY_IDS = 256;

/** Throttles currentTime WS spam per room. */
export const lastPlaybackBroadcastByRoom = new Map<string, PlaybackTimeSyncState>();

/** Coalesces concurrent advance/skip requests per room. */
export const advanceInFlightByRoom = new Map<string, Promise<void>>();

export function markCaptionTracksPending(room: Room, videoId: string | null): void {
    room.captionTracks = [];
    room.captionTracksVideoId = videoId;
}

export function resetPlaybackOccurrence(room: StoredRoom): void {
    room.playbackEpoch = (room.playbackEpoch ?? 0) + 1;
    room.latestPlaybackCommand = null;
    room.playbackCommandLedger = { senders: {}, legacyReplayIds: [] };
    resetTikTokPhotoState(room);
}

type PlaybackRequest = Extract<ClientMessage, { type: 'seek' | 'replay' }>;

/** Check and record inside the same room transaction as the playback mutation. */
export function acceptPlaybackRequest(room: StoredRoom, request: PlaybackRequest, participantId: string): boolean {
    if (request.playbackEpoch !== (room.playbackEpoch ?? 0)) {
        throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Playback occurrence changed');
    }
    if (!room.playingNow) {
        throw new RoomError(ErrorCode.INVALID_MESSAGE, 'No video is currently playing');
    }
    const ledger = room.playbackCommandLedger ??= { senders: {}, legacyReplayIds: [] };
    if (request.commandId === undefined) {
        if (request.type !== 'replay') {
            throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Missing playback command ID');
        }
        // The same-track Play Now controller uses the request envelope ID, not a command ID.
        if (ledger.legacyReplayIds.includes(request.id)) return false;
        if (ledger.legacyReplayIds.length >= MAX_LEGACY_REPLAY_IDS) {
            throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Too many legacy replays in this occurrence');
        }
        ledger.legacyReplayIds.push(request.id);
        return true;
    }

    const command = parsePlaybackCommandId(request.commandId);
    if (!command) throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid playback command ID');
    const previous = ledger.senders[command.prefix];
    if (previous && previous.participantId !== participantId) {
        throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Playback command sender changed');
    }
    if (previous && command.sequence <= previous.sequence) return false;
    // Never evict a sender within an occurrence: eviction would make old commands executable.
    if (!previous && Object.keys(ledger.senders).length >= MAX_COMMAND_SENDERS) {
        throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Too many playback senders in this occurrence');
    }
    ledger.senders[command.prefix] = { participantId, sequence: command.sequence };
    return true;
}

function resetTikTokPhotoState(room: Room): void {
    room.tiktokPhotoIndex = 0;
    room.tiktokPhotoMaxIndex = getTikTokPhotoMaxIndex({ video: room.playingNow, roomMaxIndex: 0 });
}

export function replayCurrentTrack(room: StoredRoom, commandId?: string): void {
    room.currentTime = 0;
    room.isPlaying = true;
    resetTikTokPhotoState(room);
    recordPlaybackCommand(room, 'replay', 0, commandId);
}

export function recordPlaybackCommand(
    room: StoredRoom,
    kind: PlaybackCommand['kind'],
    currentTime: number,
    commandId: string = randomUUID(),
): void {
    if (!room.playingNow) return;
    room.playbackEpoch ??= 0;
    room.playbackCommandLedger ??= { senders: {}, legacyReplayIds: [] };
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
