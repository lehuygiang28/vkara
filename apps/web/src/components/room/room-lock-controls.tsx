'use client';

import { useCallback, useMemo } from 'react';

import { useWebSocket } from '@/providers/websocket-provider';
import { useYouTubeStore } from '@/store/youtubeStore';
import { useI18n, useScopedI18n } from '@/locales/client';
import { SettingsRow } from '@/components/settings/settings-row';
import { Switch } from '@/components/ui/switch';
import { toastSessionNotReady } from '@/lib/session-toast';
import type { Room } from '@vkara/room';

/**
 * Compact lock toggle as a settings row.
 * Only participants with host role (primary or co-host) can lock or unlock.
 */
export function isRoomHost(
    room: Pick<Room, 'hostDeviceId' | 'participants'> | null | undefined,
    myDeviceId: string | null | undefined,
): boolean {
    if (!room || !myDeviceId) return false;
    const me = room.participants?.[myDeviceId];
    return me?.role === 'host' || room.hostDeviceId === myDeviceId;
}

/** Matches server `requireHost` for lockRoom / unlockRoom. */
export function canShowRoomLockControls(isInRoom: boolean, isHost: boolean): boolean {
    return isInRoom && isHost;
}

export function RoomLockControls() {
    const t = useI18n();
    const tRoom = useScopedI18n('roomSettings');
    const room = useYouTubeStore((s) => s.room);
    const { ensureConnectedAndSend } = useWebSocket();
    const myDeviceId = useYouTubeStore((s) => s.participantId);

    const isHost = useMemo(() => isRoomHost(room, myDeviceId), [room, myDeviceId]);

    const isInRoom = Boolean(room?.id && myDeviceId && room.participants?.[myDeviceId]);
    const locked = Boolean(room?.locked);
    const canToggle = canShowRoomLockControls(isInRoom, isHost);

    const onCheckedChange = useCallback(
        (next: boolean) => {
            if (!room?.id) {
                toastSessionNotReady({
                    title: t('toast.sessionNotReady'),
                    description: t('toast.sessionNotReadyDescription'),
                });
                return;
            }
            if (!isHost) return;
            ensureConnectedAndSend(next ? { type: 'lockRoom' } : { type: 'unlockRoom' });
        },
        [room?.id, isHost, ensureConnectedAndSend, t],
    );

    if (!canToggle) return null;

    return (
        <SettingsRow
            label={locked ? tRoom('roomLocked') : tRoom('lockRoom')}
            hint={tRoom('lockHint')}
            htmlFor="room-lock-toggle"
            control={
                <Switch
                    id="room-lock-toggle"
                    checked={locked}
                    onCheckedChange={onCheckedChange}
                    aria-label={locked ? tRoom('unlockRoom') : tRoom('lockRoom')}
                />
            }
        />
    );
}
