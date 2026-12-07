import { Elysia } from 'elysia';
import type { ElysiaWS } from 'elysia/ws';
import { isCorsOriginAllowed, resolveWsUpgradeCorsHeaders } from '@vkara/env/server';

import { createRoomService, type RoomService } from '@/modules/room/room-service';
import { captureUnexpected } from '@/sentry';
import { ErrorCode, RoomError, type ServerMessage } from '@vkara/room';
import { wsClientMessageSchema } from '@vkara/validators/ws/client-message';
import { wsLogger, createContextLogger } from '@/utils/logger';

const pluginLogger = createContextLogger('RoomWsPlugin');

export type RoomWsPluginOptions = {
    roomService: RoomService;
    wsConnections: Map<string, ElysiaWS>;
    sendToClient: (ws: ElysiaWS, message: ServerMessage) => void;
    /** Same value as API `CORS_ORIGINS` — WebSocket upgrades validate `Origin` separately. */
    corsOrigins?: string;
};

function handleWsError(
    ws: ElysiaWS,
    sendToClient: RoomWsPluginOptions['sendToClient'],
    error: unknown,
    requestId: string,
) {
    if (error instanceof RoomError) {
        sendToClient(ws, {
            type: 'errorWithCode',
            code: error.code,
            message: error.message,
            requestId,
        });
        // INTERNAL_ERROR is a real bug — still open an Issue.
        captureUnexpected(error, {
            tags: { area: 'ws', op: 'message' },
            extras: { clientId: ws.id, roomErrorCode: error.code },
        });
        return;
    }

    sendToClient(ws, { type: 'error', message: 'An unexpected error occurred' });
    pluginLogger.error('Unexpected WebSocket error', {
        error,
        clientId: ws.id,
    });
    captureUnexpected(error, {
        tags: { area: 'ws', op: 'message' },
        extras: { clientId: ws.id },
    });
}

export const createRoomWsPlugin = ({
    roomService,
    wsConnections,
    sendToClient,
    corsOrigins,
}: RoomWsPluginOptions) => {
    const pendingBySocket = new Map<string, Promise<void>>();
    async function serialize(id: string, work: () => Promise<void>) {
        const previous = pendingBySocket.get(id);
        const pending = (previous ?? Promise.resolve()).then(work, work);
        pendingBySocket.set(id, pending);
        try {
            await pending;
        } finally {
            if (pendingBySocket.get(id) === pending) pendingBySocket.delete(id);
        }
    }
    return new Elysia({ name: 'room-ws' }).ws('/ws', {
        beforeHandle({ request, set }) {
            const origin = request.headers.get('origin');
            if (!isCorsOriginAllowed(origin, corsOrigins)) {
                set.status = 403;
                throw new Error('Forbidden: origin not allowed');
            }
        },
        upgrade({ request, set }) {
            Object.assign(
                set.headers,
                resolveWsUpgradeCorsHeaders(request.headers.get('origin'), corsOrigins),
            );
        },
        open(ws) {
            wsLogger.info('WebSocket connected', {
                clientId: ws.id,
                remoteAddress: ws.remoteAddress,
            });
            wsConnections.set(ws.id, ws);
            sendToClient(ws, { type: 'pong' });
        },
        async close(ws) {
            let roomId: string | null = null;
            try {
                await serialize(ws.id, async () => {
                    roomId = await roomService.leaveCurrentRoom(ws);
                });
            } catch (error) {
                wsLogger.error('Error during client disconnect cleanup', {
                    clientId: ws.id,
                    error,
                });
                captureUnexpected(error, {
                    tags: { area: 'ws', op: 'disconnect' },
                    extras: { clientId: ws.id },
                });
            } finally {
                wsConnections.delete(ws.id);
            }

            wsLogger.info('WebSocket disconnected', {
                clientId: ws.id,
                roomId,
            });
        },
        async message(ws, message) {
            const parsed = wsClientMessageSchema.safeParse(message);
            if (!parsed.success) {
                sendToClient(ws, { type: 'errorWithCode', code: ErrorCode.INVALID_MESSAGE });
                return;
            }
            try {
                await serialize(ws.id, () => roomService.handleMessage(ws, parsed.data));
            } catch (error) {
                handleWsError(ws, sendToClient, error, parsed.data.id);
            }
        },
    });
};

export { createRoomService };
