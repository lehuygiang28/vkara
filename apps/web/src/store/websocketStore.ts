import { create } from 'zustand';
import { v4 as uuid } from 'uuid';
import {
    ErrorCode,
    type ConnectionStatus,
    type MessageBase,
    type ServerMessage,
} from '@vkara/room';
import type { ClientMessage } from '@vkara/validators/ws/client-message';
import type { WebSocketConfig, WebSocketState } from '@/types/websocket.type';
import {
    forgetRoomResume,
    readRoomResume,
    saveRoomResume,
    type RoomResume,
} from '@/lib/room-resume';
import { getDeviceLabel } from '@/lib/device-label';
import { useRoomRejoinSecretStore } from '@/store/roomRejoinSecretStore';
import { useYouTubeStore } from '@/store/youtubeStore';

function attachE2eBridge(): void {
    if (typeof window === 'undefined' || process.env.NODE_ENV === 'production') {
        return;
    }
    const win = window as Window & {
        __vkaraE2e?: {
            ws: {
                connectionStatus: ConnectionStatus;
                connectionEpoch: number;
                roomSessionEpoch: number;
                connect: () => void;
                disconnect: () => void;
                forceReconnect: () => void;
            };
            yt: {
                room: ReturnType<typeof useYouTubeStore.getState>['room'];
                participantId: string | null;
                setRoom: ReturnType<typeof useYouTubeStore.getState>['setRoom'];
            };
        };
    };
    if (win.__vkaraE2e) return;
    win.__vkaraE2e = {
        ws: {
            get connectionStatus() {
                return useWebSocketStore.getState().connectionStatus;
            },
            get connectionEpoch() {
                return useWebSocketStore.getState().connectionEpoch;
            },
            get roomSessionEpoch() {
                return useWebSocketStore.getState().roomSessionEpoch;
            },
            connect: () => useWebSocketStore.getState().connect(),
            disconnect: () => useWebSocketStore.getState().disconnect(),
            forceReconnect: () => useWebSocketStore.getState().forceReconnect(),
        },
        yt: {
            get room() {
                return useYouTubeStore.getState().room;
            },
            get participantId() {
                return useYouTubeStore.getState().participantId;
            },
            setRoom: (room) => useYouTubeStore.getState().setRoom(room),
        },
    };
}

class WebSocketManager {
    private static instance: WebSocketManager | null = null;
    private socket: WebSocket | null = null;
    private activeRoom: { id: string; credential?: RoomResume } | undefined;
    private pendingAdmission:
        | { id: string; roomId?: string; credential?: RoomResume; unsent?: ClientMessage }
        | undefined;
    private pendingLeave: string | undefined;
    private leaveTimeout: ReturnType<typeof setTimeout> | undefined;
    private admissionTimeout: ReturnType<typeof setTimeout> | undefined;
    private messageQueue: Map<
        string,
        {
            message: ClientMessage;
            timestamp: number;
            retries: number;
        }
    > = new Map();
    private reconnectAttempts: number = 0;
    private maxReconnectAttempts: number;
    private retryDelay: number;
    private initialRetryDelay: number;
    private maxRetryDelay: number;
    private messageTimeout: number;
    private heartbeatIntervalMs: number;
    private heartbeatTimeoutMs: number;
    private timeoutCheckerInterval: NodeJS.Timeout | null = null;
    private reconnectTimeout: NodeJS.Timeout | null = null;
    private heartbeatInterval: NodeJS.Timeout | null = null;
    private heartbeatTimeout: NodeJS.Timeout | null = null;
    private url: string;
    private reconnecting: boolean = false;
    private intentionalClose: boolean = false;
    private lastConnectionTime: number = 0;

    private constructor(config: WebSocketConfig) {
        this.url = config.url;
        this.maxReconnectAttempts = config.reconnectAttempts ?? Infinity;
        this.initialRetryDelay = config.initialRetryDelay ?? 1000;
        this.retryDelay = this.initialRetryDelay;
        this.maxRetryDelay = config.maxRetryDelay ?? 30000;
        this.messageTimeout = config.messageTimeout ?? 5000;
        this.heartbeatIntervalMs = config.heartbeatInterval ?? 25000;
        this.heartbeatTimeoutMs = config.heartbeatTimeout ?? 8000;
        this.startTimeoutChecker();
    }

    public static getInstance(config?: WebSocketConfig): WebSocketManager {
        if (!WebSocketManager.instance && config) {
            WebSocketManager.instance = new WebSocketManager(config);
        } else if (!WebSocketManager.instance) {
            throw new Error('WebSocketManager must be initialized with config first');
        }
        return WebSocketManager.instance;
    }

    public static destroyInstance(): void {
        if (WebSocketManager.instance) {
            WebSocketManager.instance.cleanup();
            WebSocketManager.instance = null;
        }
    }

    private startTimeoutChecker = () => {
        this.timeoutCheckerInterval = setInterval(() => {
            const now = Date.now();
            for (const [messageId, { message, timestamp, retries }] of this.messageQueue) {
                if (message.type === 'ping') {
                    this.messageQueue.delete(messageId);
                    continue;
                }
                if (now - timestamp > this.messageTimeout) {
                    if (retries < 3) {
                        this.messageQueue.set(messageId, {
                            message,
                            timestamp: now,
                            retries: retries + 1,
                        });
                        this.sendMessageToServer(message);
                    } else {
                        this.messageQueue.delete(messageId);
                    }
                }
            }
        }, 1000);
    };

    private cleanup = () => {
        this.intentionalClose = true;
        clearTimeout(this.leaveTimeout);
        clearTimeout(this.admissionTimeout);
        if (this.reconnectTimeout) {
            clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = null;
        }
        if (this.heartbeatInterval) {
            clearInterval(this.heartbeatInterval);
            this.heartbeatInterval = null;
        }
        if (this.timeoutCheckerInterval) {
            clearInterval(this.timeoutCheckerInterval);
            this.timeoutCheckerInterval = null;
        }
        if (this.heartbeatTimeout) {
            clearTimeout(this.heartbeatTimeout);
            this.heartbeatTimeout = null;
        }
        if (this.socket) {
            this.socket.close();
            this.socket = null;
        }
        this.reconnecting = false;
    };

    private setStatus = (status: ConnectionStatus) => {
        useWebSocketStore.setState({ connectionStatus: status });
    };

    private handleOpen = () => {
        this.reconnectAttempts = 0;
        this.retryDelay = this.initialRetryDelay;
        this.reconnecting = false;
        this.intentionalClose = false;
        this.lastConnectionTime = Date.now();
        this.clearPendingMessages();
        useWebSocketStore.setState((state) => ({
            connectionStatus: 'OPEN',
            connectionEpoch: state.connectionEpoch + 1,
            roomSessionEpoch: -1,
        }));
        const admission = this.pendingAdmission;
        if (admission?.unsent) {
            const message = admission.unsent;
            delete admission.unsent;
            this.sendAdmission(message);
        } else if (this.pendingLeave && this.activeRoom?.credential) {
            this.sendMessage<'reJoinRoom'>({ type: 'reJoinRoom', roomId: this.activeRoom.id });
        }
        this.startHeartbeat();
    };

    private handleClose = () => {
        this.setStatus('CLOSED');
        this.cleanupSocket();
        if (!this.intentionalClose) {
            this.scheduleReconnect();
        }
    };

    private cleanupSocket = () => {
        if (!this.pendingAdmission?.unsent) this.pendingAdmission = undefined;
        clearTimeout(this.leaveTimeout);
        clearTimeout(this.admissionTimeout);
        if (this.heartbeatInterval) {
            clearInterval(this.heartbeatInterval);
            this.heartbeatInterval = null;
        }
        if (this.heartbeatTimeout) {
            clearTimeout(this.heartbeatTimeout);
            this.heartbeatTimeout = null;
        }
        if (this.socket) {
            this.socket.onopen = null;
            this.socket.onclose = null;
            this.socket.onerror = null;
            this.socket.onmessage = null;
            try {
                this.socket.close();
            } catch {
                /* already closed */
            }
            this.socket = null;
        }
    };

    private handleError = () => {
        this.cleanupSocket();
        if (!this.intentionalClose) {
            this.scheduleReconnect();
        }
    };

    private handleMessage = (event: MessageEvent) => {
        try {
            const message: ServerMessage = JSON.parse(event.data);

            if (message.type === 'pong') {
                if (this.heartbeatTimeout) {
                    clearTimeout(this.heartbeatTimeout);
                    this.heartbeatTimeout = null;
                }
                return;
            }

            if (message.type === 'ack') {
                this.messageQueue.delete(message.messageId);
                return;
            }

            if (message.type === 'roomJoined') {
                const admission = this.pendingAdmission;
                if (
                    !admission ||
                    message.requestId !== admission.id ||
                    (admission.roomId && admission.roomId !== message.room.id)
                )
                    return;
                this.pendingAdmission = undefined;
                clearTimeout(this.admissionTimeout);
                const { resumeToken, ...publicMessage } = message;
                let credential = admission.credential;
                if (resumeToken && message.yourParticipantId) {
                    credential = {
                        token: resumeToken,
                        participantId: message.yourParticipantId,
                        owner: message.room.hostDeviceId === message.yourParticipantId,
                    };
                    saveRoomResume(message.room.id, credential);
                }
                this.activeRoom = { id: message.room.id, credential };
                if (this.pendingLeave) {
                    this.sendLeave({
                        type: 'leaveRoom',
                        id: this.pendingLeave,
                        timestamp: Date.now(),
                    });
                    return;
                }
                useWebSocketStore.setState((state) => ({
                    lastMessage: publicMessage,
                    roomSessionEpoch: state.connectionEpoch,
                }));
                return;
            }
            if (
                message.type === 'errorWithCode' &&
                message.requestId &&
                message.requestId === this.pendingAdmission?.id
            ) {
                const { credential, roomId } = this.pendingAdmission;
                this.pendingAdmission = undefined;
                clearTimeout(this.admissionTimeout);
                if (message.code === ErrorCode.RESUME_DENIED && credential && roomId) {
                    forgetRoomResume(roomId, credential);
                    this.activeRoom = undefined;
                    this.pendingLeave = undefined;
                }
                if (message.code === ErrorCode.RESUME_RATE_LIMITED) {
                    this.admissionTimeout = setTimeout(this.forceReconnect, 60_000);
                }
            }
            if (
                message.type === 'errorWithCode' &&
                message.requestId &&
                message.requestId === this.pendingLeave
            ) {
                this.forceReconnect();
                return;
            }
            if (
                message.type === 'leftRoom' ||
                message.type === 'roomClosed' ||
                message.type === 'kicked'
            ) {
                const active = this.activeRoom;
                if (
                    !active ||
                    (message.roomId && message.roomId !== active.id) ||
                    ('participantId' in message &&
                        message.participantId &&
                        message.participantId !== active.credential?.participantId) ||
                    (message.type === 'leftRoom' &&
                        message.requestId &&
                        message.requestId !== this.pendingLeave)
                )
                    return;
                if (
                    active.credential &&
                    (message.type !== 'leftRoom' || !active.credential.owner)
                ) {
                    forgetRoomResume(active.id, active.credential);
                }
                this.activeRoom = undefined;
                this.pendingLeave = undefined;
                clearTimeout(this.leaveTimeout);
                this.clearPendingMessages();
            }
            useWebSocketStore.setState({
                lastMessage: message,
                ...(this.activeRoom ? {} : { roomSessionEpoch: -1 }),
            });
        } catch {
            console.error('Invalid WebSocket response');
        }
    };

    private scheduleReconnect = () => {
        if (this.reconnecting || this.intentionalClose) return;
        if (this.reconnectAttempts >= this.maxReconnectAttempts) {
            console.error('Max reconnection attempts reached');
            return;
        }

        this.reconnecting = true;
        this.setStatus('CONNECTING');

        const timeSinceLastConnection = Date.now() - this.lastConnectionTime;
        const isRecentDisconnect = timeSinceLastConnection < 15000;

        const reconnectDelay = isRecentDisconnect
            ? Math.min(400, this.retryDelay)
            : this.retryDelay;

        if (this.reconnectTimeout) {
            clearTimeout(this.reconnectTimeout);
        }

        this.reconnectTimeout = setTimeout(() => {
            this.reconnectTimeout = null;
            this.reconnectAttempts++;
            this.retryDelay = Math.min(this.retryDelay * 1.5, this.maxRetryDelay);
            this.reconnecting = false;
            this.connect();
        }, reconnectDelay);
    };

    private sendHeartbeat = () => {
        if (this.socket?.readyState !== WebSocket.OPEN) return;

        if (this.heartbeatTimeout) {
            clearTimeout(this.heartbeatTimeout);
        }

        try {
            this.socket.send(
                JSON.stringify({
                    type: 'ping',
                    id: `heartbeat-${Date.now()}`,
                    timestamp: Date.now(),
                }),
            );
        } catch (error) {
            console.error('Heartbeat send failed:', error);
            this.forceReconnect();
            return;
        }

        this.heartbeatTimeout = setTimeout(() => {
            console.warn('Heartbeat timeout - reconnecting...');
            this.forceReconnect();
        }, this.heartbeatTimeoutMs);
    };

    private startHeartbeat = () => {
        if (this.heartbeatInterval) {
            clearInterval(this.heartbeatInterval);
        }
        this.sendHeartbeat();
        this.heartbeatInterval = setInterval(() => {
            this.sendHeartbeat();
        }, this.heartbeatIntervalMs);
    };

    private sendMessageToServer = (message: ClientMessage) => {
        if (this.socket?.readyState === WebSocket.OPEN) {
            try {
                this.socket.send(JSON.stringify(message));
            } catch (error) {
                console.error('Error sending message:', error);
                this.scheduleReconnect();
            }
        }
    };

    private sendAdmission(message: ClientMessage) {
        this.sendMessageToServer(message);
        clearTimeout(this.admissionTimeout);
        this.admissionTimeout = setTimeout(this.forceReconnect, this.messageTimeout);
    }

    private sendLeave(message: Extract<ClientMessage, { type: 'leaveRoom' }>) {
        this.sendMessageToServer(message);
        clearTimeout(this.leaveTimeout);
        this.leaveTimeout = setTimeout(this.forceReconnect, this.messageTimeout);
    }

    sendMessage = <T extends ClientMessage['type']>(
        messageData: Omit<Extract<ClientMessage, { type: T }>, keyof MessageBase>,
    ): string => {
        const message = {
            id: uuid(),
            timestamp: Date.now(),
            requiresAck: true,
            ...messageData,
        } as ClientMessage;
        const admission =
            message.type === 'joinRoom' ||
            message.type === 'createRoom' ||
            message.type === 'reJoinRoom';
        if (
            admission &&
            (this.pendingAdmission || (this.pendingLeave && message.type !== 'reJoinRoom'))
        )
            return '';

        if (message.type === 'reJoinRoom') {
            if (this.activeRoom && this.activeRoom.id !== message.roomId) return '';
            // An in-flight leave must never follow another tab's replacement seat.
            const credential = this.activeRoom?.credential ?? readRoomResume(message.roomId);
            if (
                !credential ||
                this.socket?.readyState !== WebSocket.OPEN ||
                (window.location.protocol === 'https:' && !this.url.startsWith('wss:'))
            )
                return '';
            this.pendingAdmission = { id: message.id, roomId: message.roomId, credential };
            this.sendAdmission({
                type: 'reJoinRoom',
                id: message.id,
                timestamp: message.timestamp,
                roomId: message.roomId,
                resume: { participantId: credential.participantId, token: credential.token },
            });
            return message.id;
        }
        if (
            message.type === 'joinRoom' &&
            !message.joinToken &&
            !message.password &&
            readRoomResume(message.roomId)
        ) {
            const { connectionEpoch, roomSessionEpoch } = useWebSocketStore.getState();
            const sameRoom = this.activeRoom?.id === message.roomId;
            const sessionLive =
                sameRoom &&
                roomSessionEpoch === connectionEpoch &&
                this.socket?.readyState === WebSocket.OPEN;
            if (!sessionLive) {
                if (this.activeRoom && !sameRoom) return '';
                if (this.socket?.readyState !== WebSocket.OPEN) {
                    this.connect();
                    return '';
                }
                return this.sendMessage<'reJoinRoom'>({ type: 'reJoinRoom', roomId: message.roomId });
            }
        }
        if (message.type === 'joinRoom' || message.type === 'createRoom') {
            if (this.activeRoom) return '';
            this.pendingAdmission = {
                id: message.id,
                roomId: message.type === 'joinRoom' ? message.roomId : undefined,
            };
        }
        if (message.type === 'leaveRoom') {
            if (!this.activeRoom) return '';
            this.pendingLeave = message.id;
            this.clearPendingMessages();
            clearTimeout(this.leaveTimeout);
            const { connectionEpoch, roomSessionEpoch } = useWebSocketStore.getState();
            if (
                this.socket?.readyState === WebSocket.OPEN &&
                connectionEpoch === roomSessionEpoch
            ) {
                this.sendLeave(message);
            } else this.connect();
            return message.id;
        } else if (
            !admission &&
            message.type !== 'ping' &&
            (this.pendingLeave ||
                this.pendingAdmission ||
                !this.activeRoom ||
                this.socket?.readyState !== WebSocket.OPEN ||
                useWebSocketStore.getState().roomSessionEpoch !==
                    useWebSocketStore.getState().connectionEpoch)
        )
            return '';

        // Attach a friendly device label on session messages when the caller omitted one.
        if (
            (message.type === 'createRoom' || message.type === 'joinRoom') &&
            !message.displayName
        ) {
            message.displayName = getDeviceLabel({
                isTvClient: message.isTvClient === true,
            });
        }

        if (message.type === 'createRoom' || message.type === 'joinRoom') {
            useRoomRejoinSecretStore.getState().stashPendingPassword(message.password);
        }

        if (message.type === 'ping') {
            this.sendMessageToServer(message);
            return message.id;
        }

        if (message.type === 'joinRoom' || message.type === 'createRoom') {
            if (this.socket?.readyState === WebSocket.OPEN) this.sendAdmission(message);
            else if (this.pendingAdmission) this.pendingAdmission.unsent = message;
            return message.id;
        }

        this.messageQueue.set(message.id, {
            message,
            timestamp: Date.now(),
            retries: 0,
        });

        if (this.socket?.readyState === WebSocket.OPEN) {
            this.sendMessageToServer(message);
        } else if (this.socket?.readyState !== WebSocket.CONNECTING) {
            this.connect();
        }

        return message.id;
    };

    isMessagePending = (messageId: string): boolean => {
        return this.messageQueue.has(messageId);
    };

    getPendingMessages = (): ClientMessage[] => {
        return Array.from(this.messageQueue.values()).map(({ message }) => message);
    };

    clearPendingMessages = () => {
        this.messageQueue.clear();
    };

    clearRoomScopedMessages = () => {
        const sessionTypes = new Set<ClientMessage['type']>([
            'ping',
            'createRoom',
            'joinRoom',
            'reJoinRoom',
            'leaveRoom',
        ]);

        for (const [messageId, { message }] of this.messageQueue) {
            if (!sessionTypes.has(message.type)) {
                this.messageQueue.delete(messageId);
            }
        }
    };

    forceReconnect = () => {
        this.intentionalClose = false;
        this.reconnecting = false;
        if (this.reconnectTimeout) {
            clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = null;
        }
        this.reconnectAttempts = 0;
        this.retryDelay = this.initialRetryDelay;
        this.cleanupSocket();
        this.connect();
    };

    connect = () => {
        if (
            typeof window !== 'undefined' &&
            (process.env.NODE_ENV === 'production' || window.location.protocol === 'https:') &&
            !this.url.startsWith('wss:')
        )
            return;
        if (this.socket?.readyState === WebSocket.OPEN) return;
        if (this.socket?.readyState === WebSocket.CONNECTING) return;

        if (this.reconnectTimeout) {
            clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = null;
        }

        this.intentionalClose = false;

        try {
            this.cleanupSocket();
            this.socket = new WebSocket(this.url);
            this.setStatus('CONNECTING');

            this.socket.onopen = this.handleOpen;
            this.socket.onclose = this.handleClose;
            this.socket.onerror = this.handleError;
            const socket = this.socket;
            socket.onmessage = (event) => {
                if (this.socket === socket) this.handleMessage(event);
            };
        } catch (error) {
            console.error('WebSocket connection error:', error);
            this.scheduleReconnect();
        }
    };

    disconnect = () => {
        this.intentionalClose = true;
        this.reconnecting = false;
        if (this.reconnectTimeout) {
            clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = null;
        }
        this.cleanupSocket();
        this.setStatus('CLOSED');
    };
}

export const useWebSocketStore = create<WebSocketState>(() => ({
    sendMessage: (() => {
        console.error('WebSocket not initialized');
        return '';
    }) as WebSocketState['sendMessage'],
    lastMessage: null,
    connectionStatus: 'CLOSED',
    connectionEpoch: 0,
    roomSessionEpoch: 0,
    connect: () => {
        console.error('WebSocket not initialized');
    },
    disconnect: () => {
        console.error('WebSocket not initialized');
    },
    forceReconnect: () => {
        console.error('WebSocket not initialized');
    },
    isMessagePending: () => false,
    getPendingMessages: () => [],
    clearPendingMessages: () => {
        console.error('WebSocket not initialized');
    },
    clearRoomScopedMessages: () => {
        console.error('WebSocket not initialized');
    },
}));

export const initializeWebSocket = (config: WebSocketConfig) => {
    const wsManager = WebSocketManager.getInstance(config);

    useWebSocketStore.setState({
        sendMessage: wsManager.sendMessage,
        connect: wsManager.connect,
        disconnect: wsManager.disconnect,
        forceReconnect: wsManager.forceReconnect,
        isMessagePending: wsManager.isMessagePending,
        getPendingMessages: wsManager.getPendingMessages,
        clearPendingMessages: wsManager.clearPendingMessages,
        clearRoomScopedMessages: wsManager.clearRoomScopedMessages,
    });

    attachE2eBridge();
    wsManager.connect();

    return () => {
        WebSocketManager.destroyInstance();
    };
};
