import { ErrorCode, normalizePersistedRoom, type Room } from '@vkara/room';
import type { ClientMessage, TvRoomRestoreState } from '@vkara/validators/ws/client-message';
import type { WebSocketState } from '@/types/websocket.type';
import { forgetRoomResume, readRoomResume } from '@/lib/room-resume';
import { isFatalRejoinError } from '@/lib/room-session-lifecycle';
import { useRoomRejoinSecretStore } from '@/store/roomRejoinSecretStore';

const RESUME_STORAGE_PREFIX = 'vkara-room-resume:';

export type TvRoomSnapshot = {
    previousRoomId: string;
    password?: string;
    restore: TvRoomRestoreState;
};

export function isTvLayoutMode(effectiveLayoutMode: string): boolean {
    return effectiveLayoutMode !== 'remote';
}

export function shouldRecoverTvRoom(
    messageType: string,
    code: ErrorCode | undefined,
    isTvLayout: boolean,
    suppressTvRecovery = false,
): boolean {
    if (!isTvLayout || suppressTvRecovery || messageType !== 'errorWithCode') return false;
    return code === ErrorCode.REJOIN_ROOM_NOT_FOUND || code === ErrorCode.RESUME_DENIED;
}

export type TvRejoinErrorPlan =
    | 'recover'
    | 'tv-lobby'
    | 'remote-clear-resume-denied'
    | 'remote-sync-session'
    | 'ignore';

const REMOTE_SESSION_SYNC_ERROR_CODES: ReadonlySet<ErrorCode> = new Set([
    ErrorCode.REJOIN_ROOM_NOT_FOUND,
    ErrorCode.ROOM_LOCKED,
    ErrorCode.INCORRECT_PASSWORD,
    ErrorCode.ROOM_NOT_FOUND,
]);

export function planTvRejoinErrorResponse(
    messageType: string,
    code: ErrorCode | undefined,
    isTvLayout: boolean,
    suppressTvRecovery = false,
): TvRejoinErrorPlan {
    if (messageType !== 'errorWithCode' || code === undefined) return 'ignore';
    if (shouldRecoverTvRoom(messageType, code, isTvLayout, suppressTvRecovery)) return 'recover';
    if (!isTvLayout && REMOTE_SESSION_SYNC_ERROR_CODES.has(code)) {
        return 'remote-sync-session';
    }
    if (isFatalRejoinError(code) || code === ErrorCode.RESUME_DENIED) {
        if (isTvLayout) return 'tv-lobby';
        if (code === ErrorCode.RESUME_DENIED) return 'remote-clear-resume-denied';
    }
    return 'ignore';
}

export function resolveTvRecoveryPreferredRoomId(
    activeRoomId: string | null | undefined,
    pendingRejoinRoomId: string | null | undefined,
): string | undefined {
    return activeRoomId ?? pendingRejoinRoomId ?? undefined;
}

export type TvInboundSessionEndPlan =
    | 'tv-lobby'
    | 'remote-clear'
    | 'remote-room-not-found-sync'
    | 'ignore';

export function planTvInboundSessionEnd(
    messageType: string,
    isTvLayout: boolean,
): TvInboundSessionEndPlan {
    if (messageType === 'roomClosed' || messageType === 'kicked') {
        return isTvLayout ? 'tv-lobby' : 'remote-clear';
    }
    if (messageType === 'roomNotFound') {
        return isTvLayout ? 'tv-lobby' : 'remote-room-not-found-sync';
    }
    return 'ignore';
}

export function shouldDeferTvBootForInvite(
    hasInviteInUrl: boolean,
    roomIdParam: string | undefined,
    activeRoomId: string | null | undefined,
): boolean {
    return Boolean(hasInviteInUrl && roomIdParam && !activeRoomId);
}

export type TvBootRoomPlan =
    | { kind: 'skip-session-synced' }
    | { kind: 'rejoin'; roomId: string }
    | { kind: 'recover-missing-resume' }
    | { kind: 'recover-stored-room-id'; roomId: string }
    | { kind: 'auto-create' }
    | { kind: 'remote-clear-missing-resume' }
    | { kind: 'idle' };

export function planTvBootRoomSession(input: {
    roomId: string | null | undefined;
    isTvLayout: boolean;
    tvSuppressAutoCreate: boolean;
    hasResumeForRoom: (roomId: string) => boolean;
    storedResumeRoomId: string | undefined;
    roomSessionAlreadySynced: boolean;
}): TvBootRoomPlan {
    const {
        roomId,
        isTvLayout,
        tvSuppressAutoCreate,
        hasResumeForRoom,
        storedResumeRoomId,
        roomSessionAlreadySynced,
    } = input;

    if (roomId) {
        if (roomSessionAlreadySynced) return { kind: 'skip-session-synced' };
        if (hasResumeForRoom(roomId)) return { kind: 'rejoin', roomId };
        if (isTvLayout) return { kind: 'recover-missing-resume' };
        return { kind: 'remote-clear-missing-resume' };
    }

    if (isTvLayout && !tvSuppressAutoCreate) {
        if (storedResumeRoomId) {
            if (hasResumeForRoom(storedResumeRoomId)) {
                return { kind: 'rejoin', roomId: storedResumeRoomId };
            }
            return { kind: 'recover-stored-room-id', roomId: storedResumeRoomId };
        }
        return { kind: 'auto-create' };
    }

    return { kind: 'idle' };
}

export function findPersistedRoomIdFromResumeStorage(preferRoomId?: string): string | undefined {
    const roomIds: string[] = [];
    try {
        for (let index = 0; index < window.localStorage.length; index += 1) {
            const key = window.localStorage.key(index);
            if (!key?.startsWith(RESUME_STORAGE_PREFIX)) continue;
            const roomId = key.slice(RESUME_STORAGE_PREFIX.length);
            if (roomId) roomIds.push(roomId);
        }
    } catch {
        // Storage may be unavailable on a TV webview.
    }
    if (roomIds.length === 0) return undefined;
    if (preferRoomId && roomIds.includes(preferRoomId)) return preferRoomId;
    roomIds.sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
    return roomIds[roomIds.length - 1];
}

export function emptyTvRoomRestoreState(): TvRoomRestoreState {
    return {
        videoQueue: [],
        playingNow: null,
        isPlaying: false,
        currentTime: 0,
        volume: 100,
        showQRInPlayer: true,
        captionsEnabled: false,
        captionsLanguage: 'en',
        captionTracks: [],
        captionTracksVideoId: null,
        tiktokPhotoIndex: 0,
        tiktokPhotoMaxIndex: 0,
    };
}

export function clearTvRecoveryCredentials(roomId: string): void {
    useRoomRejoinSecretStore.getState().forgetPassword(roomId);
    const resume = readRoomResume(roomId);
    if (resume) {
        forgetRoomResume(roomId, resume);
        return;
    }
    try {
        window.localStorage.removeItem(RESUME_STORAGE_PREFIX + roomId);
    } catch {
        // Storage may be disabled on a TV webview.
    }
}

/** Drop resume + rejoin secrets after an explicit leave so reload does not rejoin. */
export function clearTvBootCredentialsAfterExplicitLeave(roomId: string): void {
    clearTvRecoveryCredentials(roomId);
}

export function captureTvRoomSnapshot(room: Omit<Room, 'clients'> | null): TvRoomSnapshot | null {
    const normalized = normalizePersistedRoom(room);
    if (!normalized) return null;

    return {
        previousRoomId: normalized.id,
        password:
            useRoomRejoinSecretStore.getState().resolvePassword(normalized.id) ??
            normalized.password,
        restore: {
            videoQueue: [...normalized.videoQueue],
            playingNow: normalized.playingNow,
            isPlaying: normalized.isPlaying,
            currentTime: normalized.currentTime,
            volume: normalized.volume,
            showQRInPlayer: normalized.showQRInPlayer,
            captionsEnabled: normalized.captionsEnabled,
            captionsLanguage: normalized.captionsLanguage,
            captionTracks: [...normalized.captionTracks],
            captionTracksVideoId: normalized.captionTracksVideoId,
            tiktokPhotoIndex: normalized.tiktokPhotoIndex,
            tiktokPhotoMaxIndex: normalized.tiktokPhotoMaxIndex,
            autoPlayNext: normalized.autoPlayNext,
        },
    };
}

export function buildTvLayoutCreateRoomMessage(options?: {
    password?: string;
}): Omit<Extract<ClientMessage, { type: 'createRoom' }>, 'id' | 'timestamp' | 'requiresAck'> {
    return {
        type: 'createRoom',
        isTvClient: true,
        password: options?.password,
    };
}

export function buildTvRecoveryCreateRoomMessage(
    snapshot: TvRoomSnapshot,
): Omit<Extract<ClientMessage, { type: 'createRoom' }>, 'id' | 'timestamp' | 'requiresAck'> {
    return {
        type: 'createRoom',
        preferredRoomId: snapshot.previousRoomId,
        restore: snapshot.restore,
        isTvClient: true,
    };
}

export function recoverTvRoom(
    ensureConnectedAndSend: WebSocketState['sendMessage'],
    snapshot: TvRoomSnapshot | null,
    options?: { preferredRoomId?: string },
): boolean {
    if (snapshot) {
        ensureConnectedAndSend(buildTvRecoveryCreateRoomMessage(snapshot));
        return true;
    }

    const preferredRoomId = options?.preferredRoomId;
    if (preferredRoomId) {
        ensureConnectedAndSend({
            type: 'createRoom',
            preferredRoomId,
            restore: emptyTvRoomRestoreState(),
            isTvClient: true,
        });
        return true;
    }

    ensureConnectedAndSend(buildTvLayoutCreateRoomMessage());
    return true;
}