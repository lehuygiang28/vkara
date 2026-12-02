/** Whether this device may change what the room is playing. A new room has no members yet, so the opener is the host. */
export function mayControlPlayback(input: { inRoom: boolean; role: string | undefined }): boolean {
    if (!input.inRoom) return true;
    return input.role === 'host';
}

type PlaybackActorRoom =
    | {
          id?: string;
          participants?: Record<string, { role?: string } | undefined>;
      }
    | null
    | undefined;

/** Same rule, read from the room snapshot and this browser's device id. */
export function actorMayControlPlayback(
    room: PlaybackActorRoom,
    deviceId: string | null | undefined,
): boolean {
    return mayControlPlayback({
        inRoom: Boolean(room?.id),
        role: deviceId ? room?.participants?.[deviceId]?.role : undefined,
    });
}
