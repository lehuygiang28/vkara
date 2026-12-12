'use client';

import { useCallback, useEffect, useRef } from 'react';

import { useYouTubeStore } from '@/store/youtubeStore';
import { useEffectiveLayoutMode } from '@/hooks/use-viewport-layout';
import { ensureConnectedAndSend } from '@/lib/ensure-ws-send';
import { isTikTokPlayback, readPlaybackPositionSeconds } from '@/lib/active-playback';
import { acceptsYoutubePosition, shouldSuppressPlaybackBroadcast } from '@/lib/youtube-playback-sync';
import { acceptsTikTokPosition } from '@/lib/tiktok-playback-sync';
import {
    acceptSyncPlaybackPositionTime,
    observePlayback,
    PLAYBACK_TIME_BROADCAST_MIN_INTERVAL_MS,
    shouldBroadcastPlaybackTime,
    type PlaybackTimeSyncState,
} from '@vkara/room';
import { useIsRoomSessionReady } from '@/hooks/use-room-session-ready';

const PERIODIC_SYNC_INTERVAL_MS = PLAYBACK_TIME_BROADCAST_MIN_INTERVAL_MS;

/**
 * TV / laptop player reports playback position to the room at a low rate.
 * Uses syncPlaybackPosition (not seek) so remotes get anchors without re-seeking the TV.
 */
export function usePlaybackPositionSync(): void {
    const layoutModeSource = useYouTubeStore((s) => s.layoutModeSource);
    const { effectiveLayoutMode: viewportLayoutMode } = useEffectiveLayoutMode();
    const effectiveLayoutMode = layoutModeSource === 'url' ? 'player' : viewportLayoutMode;

    const playingNowId = useYouTubeStore((s) => s.room?.playingNow?.id);
    const roomId = useYouTubeStore((s) => s.room?.id);
    const isPlaying = useYouTubeStore((s) => s.room?.isPlaying ?? false);
    const isRoomSessionReady = useIsRoomSessionReady();
    const lastSentRef = useRef<PlaybackTimeSyncState | undefined>(undefined);
    const prevIsPlayingRef = useRef<boolean | undefined>(undefined);

    const sendSync = useCallback(
        (force = false) => {
            if (!roomId || !isRoomSessionReady || !playingNowId) return;
            if (shouldSuppressPlaybackBroadcast()) return;

            const { room, player, playbackCommandSeen } = useYouTubeStore.getState();
            if (room?.id !== roomId || room.playingNow?.id !== playingNowId) return;
            if (room.latestPlaybackCommand && room.latestPlaybackCommand.commandId !== playbackCommandSeen?.commandId) return;
            const serverTime = room.currentTime;
            const seconds = readPlaybackPositionSeconds({
                video: room.playingNow,
                youtubePlayer: player,
                roomIsPlaying: room.isPlaying,
                roomCurrentTime: serverTime,
            });
            if (seconds === null || !(isTikTokPlayback({ video: room.playingNow })
                ? acceptsTikTokPosition()
                : acceptsYoutubePosition(player, seconds))) return;
            const accepted = acceptSyncPlaybackPositionTime(serverTime, seconds);
            if (accepted === null) {
                return;
            }

            const previous = serverTime;
            if (!force && !shouldBroadcastPlaybackTime(lastSentRef.current, accepted, previous)) {
                return;
            }

            lastSentRef.current = { at: Date.now(), seconds: accepted };
            ensureConnectedAndSend({
                type: 'syncPlaybackPosition',
                time: accepted,
                videoId: playingNowId,
                force,
                observation: observePlayback(room),
            });
        },
        [roomId, isRoomSessionReady, playingNowId],
    );

    useEffect(() => {
        lastSentRef.current = undefined;
        prevIsPlayingRef.current = undefined;
    }, [playingNowId]);

    useEffect(() => {
        if (effectiveLayoutMode === 'remote') return;
        if (!roomId) return;

        const wasPlaying = prevIsPlayingRef.current;
        prevIsPlayingRef.current = isPlaying;

        if (wasPlaying === true && !isPlaying) {
            sendSync(true);
        }
    }, [effectiveLayoutMode, roomId, isPlaying, sendSync]);

    useEffect(() => {
        if (effectiveLayoutMode === 'remote') return;
        if (!roomId || !isPlaying) return;

        const tick = () => sendSync();

        tick();
        const id = window.setInterval(tick, PERIODIC_SYNC_INTERVAL_MS);
        return () => window.clearInterval(id);
    }, [effectiveLayoutMode, roomId, isPlaying, sendSync]);
}
