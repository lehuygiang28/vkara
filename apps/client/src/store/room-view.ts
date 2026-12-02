export type RoomViewVideo = {
    id: string;
    title?: string;
    duration?: number;
    duration_formatted?: string;
    source?: string;
    url?: string;
    type?: string;
    views?: number;
    isLive?: boolean;
    uploadedAt?: string;
    tiktokImageCount?: number;
    channels?: readonly { name?: string; verified?: boolean }[];
    thumbnails?: readonly { url?: string; width?: number; height?: number }[];
};

export type RoomViewSlice = {
    id?: string;
    isPlaying?: boolean;
    playingNow?: RoomViewVideo | null;
    videoQueue?: readonly { id: string }[];
    historyQueue?: readonly { id: string }[];
    locked?: boolean;
    hostDeviceId?: string;
    creatorId?: string;
    autoPlayNext?: boolean;
    autoPlayCandidate?: { video?: { id: string }; forVideoId?: string } | null;
    /** Synced onto `state.volume` at join. The slider reads that field, so it is not part of this view. */
    volume?: number;
    /** Present on every playback sync. Compared nowhere below, so a clock tick keeps the previous snapshot. */
    currentTime?: number;
    lastActivity?: number;
    showQRInPlayer?: boolean;
    captionsEnabled?: boolean;
    captionsLanguage?: string;
    captionTracksVideoId?: string | null;
    captionTracks?: readonly { languageCode?: string; displayName?: string; kind?: string }[];
    tiktokPhotoIndex?: number;
    tiktokPhotoMaxIndex?: number;
    hasPassword?: boolean;
    password?: string;
    participants?: Record<
        string,
        | {
              role?: string;
              displayName?: string;
              connectionIds?: readonly string[];
              isTvConnection?: boolean;
              isAgent?: boolean;
          }
        | undefined
    >;
};

function sameIds(
    left: readonly { id: string }[] | undefined,
    right: readonly { id: string }[] | undefined,
): boolean {
    if (left === right) return true;
    if (!left || !right || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
        if (left[index]?.id !== right[index]?.id) return false;
    }
    return true;
}

export function sameCaptionTracks(
    left: readonly { languageCode?: string; displayName?: string; kind?: string }[] | undefined,
    right: readonly { languageCode?: string; displayName?: string; kind?: string }[] | undefined,
): boolean {
    if (left === right) return true;
    if (!left || !right || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
        const a = left[index];
        const b = right[index];
        if (
            !a ||
            !b ||
            a.languageCode !== b.languageCode ||
            a.displayName !== b.displayName ||
            a.kind !== b.kind
        ) {
            return false;
        }
    }
    return true;
}

export function sameVideoIds(
    left: readonly { id: string }[] | undefined,
    right: readonly { id: string }[] | undefined,
): boolean {
    return sameIds(left, right);
}

function sameStrings(
    left: readonly string[] | undefined,
    right: readonly string[] | undefined,
): boolean {
    if (left === right) return true;
    if (!left || !right || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
        if (left[index] !== right[index]) return false;
    }
    return true;
}

export function sameParticipants(
    left: RoomViewSlice['participants'],
    right: RoomViewSlice['participants'],
): boolean {
    if (left === right) return true;
    if (!left || !right) return !left && !right;
    const leftIds = Object.keys(left);
    if (leftIds.length !== Object.keys(right).length) return false;
    for (const id of leftIds) {
        const a = left[id];
        const b = right[id];
        if (
            !a ||
            !b ||
            a.role !== b.role ||
            a.displayName !== b.displayName ||
            a.isTvConnection !== b.isTvConnection ||
            a.isAgent !== b.isAgent ||
            !sameStrings(a.connectionIds, b.connectionIds)
        ) {
            return false;
        }
    }
    return true;
}

/** True when nothing the remote UI draws has changed. Playback seconds are not part of the view. */
export function sameRoomView(
    left: RoomViewSlice | null | undefined,
    right: RoomViewSlice | null | undefined,
): boolean {
    if (left === right) return true;
    if (!left || !right) return false;
    return (
        left.id === right.id &&
        left.isPlaying === right.isPlaying &&
        samePlayingVideo(left.playingNow, right.playingNow) &&
        sameIds(left.videoQueue, right.videoQueue) &&
        sameIds(left.historyQueue, right.historyQueue) &&
        left.locked === right.locked &&
        left.hostDeviceId === right.hostDeviceId &&
        left.creatorId === right.creatorId &&
        left.autoPlayNext === right.autoPlayNext &&
        (left.autoPlayCandidate?.forVideoId ?? null) ===
            (right.autoPlayCandidate?.forVideoId ?? null) &&
        (left.autoPlayCandidate?.video?.id ?? null) ===
            (right.autoPlayCandidate?.video?.id ?? null) &&
        left.showQRInPlayer === right.showQRInPlayer &&
        left.captionsEnabled === right.captionsEnabled &&
        left.captionsLanguage === right.captionsLanguage &&
        (left.captionTracksVideoId ?? null) === (right.captionTracksVideoId ?? null) &&
        sameCaptionTracks(left.captionTracks, right.captionTracks) &&
        left.tiktokPhotoIndex === right.tiktokPhotoIndex &&
        left.tiktokPhotoMaxIndex === right.tiktokPhotoMaxIndex &&
        left.hasPassword === right.hasPassword &&
        left.password === right.password &&
        sameParticipants(left.participants, right.participants)
    );
}

function sameChannels(left: RoomViewVideo['channels'], right: RoomViewVideo['channels']): boolean {
    if (left === right) return true;
    if (!left || !right || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
        const a = left[index];
        const b = right[index];
        if (!a || !b || a.name !== b.name || a.verified !== b.verified) return false;
    }
    return true;
}

function sameThumbnails(
    left: RoomViewVideo['thumbnails'],
    right: RoomViewVideo['thumbnails'],
): boolean {
    if (left === right) return true;
    if (!left || !right || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
        const a = left[index];
        const b = right[index];
        if (!a || !b || a.url !== b.url || a.width !== b.width || a.height !== b.height) {
            return false;
        }
    }
    return true;
}

/** True when the painted track is unchanged, including title, art, channel, and view count. */
export function samePlayingVideo(
    left: RoomViewVideo | null | undefined,
    right: RoomViewVideo | null | undefined,
): boolean {
    if (left === right) return true;
    if (!left || !right) return false;
    return (
        left.id === right.id &&
        left.title === right.title &&
        left.duration === right.duration &&
        left.duration_formatted === right.duration_formatted &&
        left.source === right.source &&
        left.url === right.url &&
        left.type === right.type &&
        left.views === right.views &&
        left.isLive === right.isLive &&
        left.uploadedAt === right.uploadedAt &&
        left.tiktokImageCount === right.tiktokImageCount &&
        sameChannels(left.channels, right.channels) &&
        sameThumbnails(left.thumbnails, right.thumbnails)
    );
}
