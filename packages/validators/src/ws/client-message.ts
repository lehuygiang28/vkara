import { z } from 'zod';

import { youtubeVideoSchema } from '../youtube/video';

const messageBaseSchema = z.object({
    id: z.string(),
    timestamp: z.number(),
    requiresAck: z.boolean().optional(),
    /** Client-generated anonymous device id (see apps/web/src/lib/device-id). Optional for backward compat. */
    deviceId: z.string().optional(),
});

const captionTrackSchema = z.object({
    languageCode: z.string(),
    displayName: z.string(),
    kind: z.string().optional(),
});

export const tvRoomRestoreSchema = z.object({
    videoQueue: z.array(youtubeVideoSchema),
    playingNow: youtubeVideoSchema.nullable(),
    isPlaying: z.boolean(),
    currentTime: z.number(),
    volume: z.number(),
    showQRInPlayer: z.boolean(),
    captionsEnabled: z.boolean(),
    captionsLanguage: z.string(),
    captionTracks: z.array(captionTrackSchema),
    captionTracksVideoId: z.string().nullable(),
    tiktokPhotoIndex: z.number(),
    tiktokPhotoMaxIndex: z.number(),
    autoPlayNext: z.boolean().optional(),
});

/**
 * Display-name schema shared between create/join/rejoin/setDisplayName.
 * Trim whitespace then cap length; `optional()` only for join/create messages.
 * The runtime guard in apps/api/src/modules/room/room-service.ts drops empty results
 * (so a whitespace-only `displayName` is treated as "use the auto-generated fallback").
 */
export const displayNameSchema = z.string().trim().max(40);

const withBase = <T extends z.ZodRawShape>(shape: T) => messageBaseSchema.extend(shape);

const playbackCounterSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const playbackObservationSchema = z.object({
    playbackEpoch: playbackCounterSchema,
    revision: playbackCounterSchema,
});

const playbackCommandIdPattern =
    /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}):([1-9][0-9]{0,15})$/;

export function parsePlaybackCommandId(id: string) {
    const match = playbackCommandIdPattern.exec(id);
    if (!match?.[1] || !match[2] || match[0] !== id) return null;
    const sequence = Number(match[2]);
    return Number.isSafeInteger(sequence) ? { prefix: match[1], sequence } : null;
}

const playbackCommandIdSchema = z.string().refine((id) => parsePlaybackCommandId(id) !== null);

export type PlaybackObservation = z.infer<typeof playbackObservationSchema>;

export const idleBackgroundSettingsSchema = z
    .object({
        playlistUrl: z.string().nullish(),
        enabled: z.boolean().nullish(),
        defaultMuted: z.boolean().nullish(),
        autoHideMinutes: z.number().int().min(1).max(60).nullish(),
        shuffle: z.boolean().nullish(),
        startAtSeconds: z.number().int().min(0).max(600).nullish(),
    })
    .strict();

export const wsClientMessageSchema = z.discriminatedUnion('type', [
    withBase({ type: z.literal('ping') }),
    withBase({
        type: z.literal('createRoom'),
        password: z.string().optional(),
        preferredRoomId: z.string().optional(),
        restore: tvRoomRestoreSchema.optional(),
        isTvClient: z.boolean().optional(),
        displayName: displayNameSchema.optional(),
        isAgent: z.boolean().optional(),
    }),
    withBase({
        type: z.literal('joinRoom'),
        roomId: z.string(),
        password: z.string().optional(),
        joinToken: z.string().optional(),
        isTvClient: z.boolean().optional(),
        displayName: displayNameSchema.optional(),
        isAgent: z.boolean().optional(),
    }),
    withBase({
        type: z.literal('reJoinRoom'),
        roomId: z.string(),
        resume: z
            .object({
                participantId: z.string().uuid(),
                token: z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/),
            })
            .optional(),
        password: z.string().optional(),
        joinToken: z.string().optional(),
        isTvClient: z.boolean().optional(),
        displayName: displayNameSchema.optional(),
        isAgent: z.boolean().optional(),
    }),
    withBase({ type: z.literal('leaveRoom') }),
    withBase({ type: z.literal('mintJoinToken') }),
    withBase({ type: z.literal('closeRoom') }),
    withBase({ type: z.literal('lockRoom') }),
    withBase({ type: z.literal('unlockRoom') }),
    withBase({ type: z.literal('claimHost') }),
    // `targetDeviceId` must not be named `deviceId` — base messages already use
    // `deviceId` for the acting client identity (see room-service handleMessage).
    withBase({
        type: z.literal('kickParticipant'),
        targetDeviceId: z.string().min(1).max(128),
    }),
    withBase({
        type: z.literal('promoteParticipant'),
        targetDeviceId: z.string().min(1).max(128),
    }),
    withBase({
        type: z.literal('demoteParticipant'),
        targetDeviceId: z.string().min(1).max(128),
    }),
    withBase({ type: z.literal('setDisplayName'), displayName: displayNameSchema }),
    withBase({ type: z.literal('sendMessage'), message: z.string() }),
    withBase({ type: z.literal('addVideo'), video: youtubeVideoSchema }),
    withBase({
        type: z.literal('addVideos'),
        videos: z.array(youtubeVideoSchema).min(1).max(200),
    }),
    withBase({ type: z.literal('removeVideoFromQueue'), videoId: z.string() }),
    withBase({ type: z.literal('playNow'), video: youtubeVideoSchema }),
    withBase({ type: z.literal('nextVideo') }),
    withBase({ type: z.literal('setVolume'), volume: z.number() }),
    withBase({ type: z.literal('setShowQRInPlayer'), show: z.boolean() }),
    withBase({ type: z.literal('setCaptionsEnabled'), enabled: z.boolean() }),
    withBase({
        type: z.literal('setIdleBackgroundSettings'),
        settings: idleBackgroundSettingsSchema,
    }),
    withBase({ type: z.literal('setAutoPlayNext'), enabled: z.boolean() }),
    withBase({
        type: z.literal('setAutoPlayCandidate'),
        video: youtubeVideoSchema,
        forVideoId: z.string(),
    }),
    withBase({ type: z.literal('setCaptionsLanguage'), languageCode: z.string() }),
    withBase({
        type: z.literal('syncCaptionTracks'),
        videoId: z.string(),
        tracks: z.array(captionTrackSchema),
    }),
    withBase({
        type: z.literal('replay'),
        id: z.string().min(1).max(100),
        commandId: playbackCommandIdSchema.optional(),
        playbackEpoch: playbackCounterSchema,
    }),
    withBase({ type: z.literal('play') }),
    withBase({ type: z.literal('pause'), observation: playbackObservationSchema }),
    withBase({
        type: z.literal('seek'),
        time: z.number().nonnegative(),
        commandId: playbackCommandIdSchema,
        playbackEpoch: playbackCounterSchema,
    }),
    withBase({
        type: z.literal('syncPlaybackPosition'),
        time: z.number(),
        /** Must match `room.playingNow.id` so stale TV embed time cannot bleed after next/playNow. */
        videoId: z.string(),
        force: z.boolean().optional(),
        observation: playbackObservationSchema,
    }),
    withBase({ type: z.literal('videoFinished') }),
    withBase({ type: z.literal('skipUnplayableVideo'), videoId: z.string() }),
    withBase({ type: z.literal('moveToTop'), videoId: z.string() }),
    withBase({ type: z.literal('shuffleQueue') }),
    withBase({ type: z.literal('clearQueue') }),
    withBase({ type: z.literal('clearHistory') }),
    withBase({ type: z.literal('addVideoAndMoveToTop'), video: youtubeVideoSchema }),
    withBase({ type: z.literal('importPlaylist'), playlistUrlOrId: z.string() }),
    withBase({
        type: z.literal('tiktokNavigatePhoto'),
        index: z.number().int().nonnegative(),
        videoId: z.string(),
    }),
    withBase({
        type: z.literal('syncTikTokPhotoIndex'),
        index: z.number().int().nonnegative(),
        maxIndex: z.number().int().nonnegative(),
        videoId: z.string(),
        observation: playbackObservationSchema,
    }),
]);

export type ClientMessage = z.infer<typeof wsClientMessageSchema>;
export type TvRoomRestoreState = z.infer<typeof tvRoomRestoreSchema>;
