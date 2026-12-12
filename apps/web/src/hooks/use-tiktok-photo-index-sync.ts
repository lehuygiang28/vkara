'use client';

import { useEffect } from 'react';
import { observePlayback } from '@vkara/room';

import { ensureConnectedAndSend } from '@/lib/ensure-ws-send';
import { useIsRoomSessionReady } from '@/hooks/use-room-session-ready';
import { useYouTubeStore } from '@/store/youtubeStore';
import {
    getTikTokPlayerIdentity,
    getTikTokPhotoMaxImageIndex,
    isTikTokPhotoResetPending,
    setTikTokPhotoImageChangeHandler,
} from '@/lib/tiktok-playback-sync';
import { selectTikTokPhotoSyncPlayingNowId } from '@/lib/tiktok-host-store-selectors';
import { getPendingAppliedReplayId, hasPendingPlaybackCommand } from '@/lib/youtube-playback-sync';

/**
 * TV / laptop player reports TikTok photo carousel index to the room so remotes stay in sync.
 *
 * `playingNowId` is a primitive so zustand Object.is stays stable (see hidden-play-guard).
 */
export function useTikTokPhotoIndexSync(): void {
    const layoutModeSource = useYouTubeStore((s) => s.layoutModeSource);
    const isHostPlayer = layoutModeSource === 'url' || layoutModeSource === 'user';

    const photoPlayingNowId = useYouTubeStore(selectTikTokPhotoSyncPlayingNowId);
    const isRoomSessionReady = useIsRoomSessionReady();

    useEffect(() => {
        if (!isHostPlayer) {
            setTikTokPhotoImageChangeHandler(null);
            return;
        }
        if (!photoPlayingNowId || !isRoomSessionReady) {
            setTikTokPhotoImageChangeHandler(null);
            return;
        }

        let deferred: {
            id: string;
            creatorId: string;
            epoch: number;
            playerIdentity: number;
            seenCommandId: string | undefined;
            localReplayId: string | undefined;
            index: number;
        } | undefined;
        const report = (index: number) => {
            const { room, playbackCommandSeen } = useYouTubeStore.getState();
            if (room?.playingNow?.id !== photoPlayingNowId) return;
            const unseen = room.latestPlaybackCommand?.commandId !== playbackCommandSeen?.commandId
                ? room.latestPlaybackCommand : undefined;
            const localReplayId = getPendingAppliedReplayId();
            if (unseen?.kind === 'replay' && unseen.commandId !== localReplayId) {
                deferred = undefined;
                return;
            }
            if (hasPendingPlaybackCommand() || unseen) {
                deferred = {
                    id: room.id,
                    creatorId: room.creatorId,
                    epoch: room.playbackEpoch ?? 0,
                    playerIdentity: getTikTokPlayerIdentity(),
                    seenCommandId: playbackCommandSeen?.commandId,
                    localReplayId,
                    index,
                };
                return;
            }
            deferred = undefined;
            ensureConnectedAndSend({
                type: 'syncTikTokPhotoIndex',
                index,
                maxIndex: getTikTokPhotoMaxImageIndex(),
                videoId: photoPlayingNowId,
                observation: observePlayback(room),
            });
        };
        setTikTokPhotoImageChangeHandler(report);
        const unsubscribe = useYouTubeStore.subscribe(({ room, playbackCommandSeen }) => {
            if (!deferred) return;
            const { id, creatorId, epoch, playerIdentity, seenCommandId, localReplayId, index } = deferred;
            const latest = room?.latestPlaybackCommand;
            const pendingReplayId = getPendingAppliedReplayId();
            if (room?.id !== id || room.creatorId !== creatorId || (room.playbackEpoch ?? 0) !== epoch ||
                room.playingNow?.id !== photoPlayingNowId || playerIdentity !== getTikTokPlayerIdentity() ||
                isTikTokPhotoResetPending() || (pendingReplayId !== undefined && pendingReplayId !== localReplayId) ||
                (latest?.kind === 'replay' && latest.commandId !== seenCommandId && latest.commandId !== localReplayId)) {
                deferred = undefined;
                return;
            }
            if (hasPendingPlaybackCommand() || (latest && latest.commandId !== playbackCommandSeen?.commandId)) return;
            report(index);
        });

        return () => {
            unsubscribe();
            setTikTokPhotoImageChangeHandler(null);
        };
    }, [isHostPlayer, photoPlayingNowId, isRoomSessionReady]);
}
