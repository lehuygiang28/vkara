import { matchesPlaybackObservation, type PlaybackCommand, type Room, type ServerMessage } from '@vkara/room';

type PlaybackRoom = Omit<Room, 'clients'>;
type CommandKind = PlaybackCommand['kind'];

export type PendingPlaybackIntent = {
    id: string;
    kind: CommandKind;
    seconds: number;
    appliedLocally: boolean;
    status: 'waiting-session' | 'sent' | 'cancelled';
    priorReplayId?: string;
    appliedReplayId?: string;
};

type Pending = PendingPlaybackIntent | null;
export type PlaybackIntent = { pending: Pending; localPrefix: string | undefined };

export function queuePlaybackIntent(
    pending: Pending,
    command: Pick<PendingPlaybackIntent, 'id' | 'kind' | 'seconds' | 'appliedLocally'>,
): PendingPlaybackIntent {
    const { id, kind, appliedLocally } = command;
    return {
        ...command,
        status: 'waiting-session',
        priorReplayId: kind === 'seek' && pending?.status === 'waiting-session'
            ? (pending.kind === 'replay' ? pending.id : pending.priorReplayId)
            : undefined,
        appliedReplayId: kind === 'replay' && appliedLocally ? id : pending?.appliedReplayId,
    };
}

export function cancelPlaybackIntent(pending: Pending, id = pending?.id): Pending {
    if (pending?.status !== 'waiting-session' || pending.id !== id) return pending;
    return pending.appliedLocally || pending.appliedReplayId ? { ...pending, status: 'cancelled' } : null;
}

function resolveEcho(
    { pending, localPrefix }: PlaybackIntent,
    command: PlaybackCommand,
    rejoining: boolean,
): { outcome: 'apply' | 'acknowledged' | 'superseded'; pending: Pending } {
    if (pending?.id === command.commandId) {
        return { outcome: pending.appliedLocally ? 'acknowledged' : 'apply', pending: null };
    }
    const suffix = localPrefix && command.commandId.startsWith(localPrefix)
        ? command.commandId.slice(localPrefix.length) : '';
    const isEarlierLocalEcho = pending?.status === 'sent' && localPrefix && pending.id.startsWith(localPrefix) &&
        /^[1-9]\d*$/.test(suffix) && Number(suffix) < Number(pending.id.slice(localPrefix.length));
    if (pending?.status === 'waiting-session' || (!rejoining && isEarlierLocalEcho)) {
        return { outcome: 'superseded', pending };
    }
    return {
        outcome: 'apply',
        pending: pending && {
            ...pending,
            appliedLocally: false,
            appliedReplayId: command.kind === 'replay' ? undefined : pending.appliedReplayId,
        },
    };
}

function unseenOccurrenceCommand(
    room: PlaybackRoom,
    command: PlaybackCommand | null | undefined,
    seen: PlaybackCommand | null,
): PlaybackCommand | null {
    return command && isOccurrenceCommand(room, command, room.playbackEpoch) && !hasSeenCommand(seen, command)
        ? command : null;
}

function isOccurrenceCommand(room: PlaybackRoom, command: PlaybackCommand, epoch: Room['playbackEpoch']): boolean {
    return command.roomId === room.id && command.videoId === room.playingNow?.id &&
        typeof command.commandId === 'string' && command.commandId.length > 0 &&
        Number.isSafeInteger(command.playbackEpoch) && command.playbackEpoch >= 0 && command.playbackEpoch === epoch &&
        Number.isSafeInteger(command.revision) && command.revision > 0 && Number.isFinite(command.currentTime) &&
        (command.kind === 'seek' ? command.currentTime >= 0 : command.kind === 'replay' && command.currentTime === 0);
}

function hasSeenCommand(seen: PlaybackCommand | null, command: PlaybackCommand): boolean {
    return seen?.roomId === command.roomId && (seen.playbackEpoch > command.playbackEpoch ||
        (seen.playbackEpoch === command.playbackEpoch && seen.revision >= command.revision));
}

export function transitionPlaybackCommand({ room, seen, intent, message }: {
    room: PlaybackRoom;
    seen: PlaybackCommand | null;
    intent: PlaybackIntent;
    message: Extract<ServerMessage, { type: 'playbackSeeked' | 'replay' }>;
}) {
    const { command } = message;
    const replay = message.type === 'replay';
    if (!room.playingNow || !command || command.kind !== (replay ? 'replay' : 'seek') ||
        !isOccurrenceCommand(room, command, room.playbackEpoch ?? 0)) return null;

    const latest = room.latestPlaybackCommand;
    if ((latest?.playbackEpoch === command.playbackEpoch && latest.revision > command.revision) ||
        hasSeenCommand(seen, command)) {
        return intent.pending?.id === command.commandId ? { kind: 'stale-ack' as const, pending: null } : null;
    }

    const { outcome, pending } = resolveEcho(intent, command, false);
    return {
        kind: 'command' as const,
        outcome,
        pending,
        command,
        room: {
            ...room,
            latestPlaybackCommand: command,
            ...(replay ? { isPlaying: true, tiktokPhotoIndex: 0 } : {}),
            currentTime: outcome === 'superseded' ? room.currentTime : command.currentTime,
        },
    };
}

export function recoverablePlaybackCommand(room: PlaybackRoom, seen: PlaybackCommand | null, pending: Pending) {
    return pending ? null : unseenOccurrenceCommand(room, room.latestPlaybackCommand, seen);
}

function playbackEpoch(room: PlaybackRoom | null): number {
    return room?.playbackEpoch ?? 0;
}

function wantsDeferredPlay(intent: PendingPlaybackIntent): boolean {
    return intent.kind === 'replay' || Boolean(intent.priorReplayId);
}

export function transitionPlaybackJoin({ previous, joined, seen, intent, participantChanged }: {
    previous: PlaybackRoom | null;
    joined: PlaybackRoom | null;
    seen: PlaybackCommand | null;
    intent: PlaybackIntent;
    participantChanged: boolean;
}) {
    const sameRoom = previous?.id === joined?.id && previous?.creatorId === joined?.creatorId;
    const retainedVideo = Boolean(sameRoom && joined?.playingNow && previous?.playingNow?.id === joined.playingNow.id);
    const sameOccurrence = retainedVideo && playbackEpoch(previous) === playbackEpoch(joined);
    let pending = !sameOccurrence ? null : participantChanged ? cancelPlaybackIntent(intent.pending) : intent.pending;
    let playbackCommandSeen = sameRoom ? seen : null;
    let room = joined;
    let seekCommand: PlaybackCommand | null = null;
    const latest = joined?.latestPlaybackCommand;
    const unseen = joined && unseenOccurrenceCommand(joined, latest, playbackCommandSeen);
    if (joined && unseen) {
        if (!sameOccurrence) {
            playbackCommandSeen = unseen;
        } else {
            const echo = resolveEcho({ ...intent, pending }, unseen, true);
            pending = echo.pending;
            if (echo.outcome === 'acknowledged') playbackCommandSeen = unseen;
            if (echo.outcome === 'apply') {
                seekCommand = unseen;
                room = { ...joined, currentTime: unseen.currentTime };
            }
        }
    }

    const deferred = pending?.status === 'waiting-session' ? pending : null;
    if (room && deferred) {
        room = { ...room, currentTime: deferred.seconds, isPlaying: room.isPlaying || wantsDeferredPlay(deferred) };
    }
    const unconfirmed = deferred ? null : pending;
    return {
        room,
        pending: deferred,
        pendingDuringSeek: pending,
        playbackCommandSeen,
        resetTrack: !sameOccurrence,
        seekSnapshot: retainedVideo && !sameOccurrence,
        seekCommand,
        restoreAnchor: Boolean(unconfirmed?.appliedLocally && (!latest || hasSeenCommand(seen, latest))),
        restorePhoto: Boolean(unconfirmed?.appliedReplayId && unconfirmed.appliedReplayId !== latest?.commandId),
    };
}

export function transitionPlaybackUpdate(previous: PlaybackRoom | null, room: PlaybackRoom | null, pending: Pending) {
    if (!previous || !room || previous.id !== room.id || playbackEpoch(room) < playbackEpoch(previous)) return null;
    const sameVideo = (previous.playingNow?.id ?? null) === (room.playingNow?.id ?? null);
    const resetTrack = !sameVideo || playbackEpoch(previous) !== playbackEpoch(room);
    if (!resetTrack) {
        const latest = previous.latestPlaybackCommand;
        if (latest && latest.revision > (room.latestPlaybackCommand?.revision ?? 0)) {
            room = {
                ...room,
                latestPlaybackCommand: latest,
                currentTime: previous.currentTime,
                isPlaying: previous.isPlaying,
                tiktokPhotoIndex: previous.tiktokPhotoIndex,
                tiktokPhotoMaxIndex: previous.tiktokPhotoMaxIndex,
            };
        } else if (pending) {
            room = { ...room, currentTime: previous.currentTime };
        }
        if (pending?.status === 'waiting-session' && wantsDeferredPlay(pending)) room = { ...room, isPlaying: true };
    }
    return { room, resetTrack, applyPlayState: sameVideo && previous.isPlaying !== room.isPlaying };
}

export function acceptsPlaybackObservation(room: PlaybackRoom, observation: Parameters<typeof matchesPlaybackObservation>[1], pending: Pending): boolean {
    return !pending && matchesPlaybackObservation(room, observation);
}
