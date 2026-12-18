'use client';

import { useMemo } from 'react';
import { resolveRoomPasswordForShare } from '@vkara/room';

import { selectRejoinPassword, useRoomRejoinSecretStore } from '@/store/roomRejoinSecretStore';
import { useRoomSettingsStore } from '@/store/roomSettingsStore';
import { useYouTubeStore } from '@/store/youtubeStore';

/** Room, host role and the password used when sharing the room, as the settings show them. */
export function useRoomShare() {
    const room = useYouTubeStore((s) => s.room);
    const myDeviceId = useYouTubeStore((s) => s.participantId);
    const roomPassword = useRoomSettingsStore((s) => s.roomPassword);

    const isHost = useMemo(() => {
        if (!room || !myDeviceId) return false;
        const me = room.participants?.[myDeviceId];
        return me?.role === 'host' || room.hostDeviceId === myDeviceId;
    }, [room, myDeviceId]);

    const storedRejoinPassword = useRoomRejoinSecretStore(selectRejoinPassword(room?.id));
    const sharePassword = room
        ? resolveRoomPasswordForShare(room.password, storedRejoinPassword ?? roomPassword)
        : roomPassword;

    return { room, isHost, storedRejoinPassword, sharePassword };
}
