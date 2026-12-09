import type { ElysiaWS } from 'elysia/ws';

import { cleanUpRoomField } from '@/utils/common';
import { publishToRoom } from '@/modules/room/room-broadcast';
import type { StoredRoom } from '@/modules/room/guest-resume';
import type { ServerMessage } from '@vkara/room';

export function notifyGuestHostPromotions(
    roomId: string,
    room: StoredRoom,
    promotedDeviceIds: string[],
    wsConnections: Map<string, ElysiaWS>,
    sendToClient: (ws: ElysiaWS, message: ServerMessage) => void,
): void {
    if (promotedDeviceIds.length === 0 || room.clients.length === 0) return;
    publishToRoom(roomId, { type: 'roomUpdate', room: cleanUpRoomField(room) });
    for (const deviceId of promotedDeviceIds) {
        const participant = room.participants[deviceId];
        if (!participant || participant.role !== 'host') continue;
        for (const connectionId of participant.connectionIds) {
            const hostWs = wsConnections.get(connectionId);
            if (hostWs) {
                sendToClient(hostWs, { type: 'youAreHost' });
            }
        }
    }
}