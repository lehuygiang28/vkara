'use client';

import { useEffect } from 'react';
import { observePlayback } from '@vkara/room';

import { ensureConnectedAndSend } from '@/lib/ensure-ws-send';
import { useIsRoomSessionReady } from '@/hooks/use-room-session-ready';
import { useYouTubeStore } from '@/store/youtubeStore';
import {
    getTikTokPhotoImageIndex,
    getTikTokPhotoMaxImageIndex,
    setTikTokPhotoImageChangeHandler,
} from '@/lib/tiktok-playback-sync';
import { selectTikTokPhotoSyncPlayingNowId } from '@/lib/tiktok-host-store-selectors';
import { hasPendingPlaybackCommand } from '@/lib/youtube-playback-sync';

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

        let deferred: { id: string; creatorId: string; epoch: number; revision: number } | undefined;
        const publish = (index: number) => {
            const { room, playbackCommandSeen } = useYouTubeStore.getState();
            if (room?.playingNow?.id !== photoPlayingNowId) return;
            if (hasPendingPlaybackCommand() || (room.latestPlaybackCommand &&
                room.latestPlaybackCommand.commandId !== playbackCommandSeen?.commandId)) {
                deferred = { id: room.id, creatorId: room.creatorId, epoch: room.playbackEpoch ?? 0,
                    revision: room.latestPlaybackCommand?.revision ?? 0 };
                return;
            }
            ensureConnectedAndSend({
                type: 'syncTikTokPhotoIndex',
                index,
                maxIndex: getTikTokPhotoMaxImageIndex(),
                videoId: photoPlayingNowId,
                observation: observePlayback(room),
            });
        };
        setTikTokPhotoImageChangeHandler(publish);
        const unsubscribe = useYouTubeStore.subscribe(({ room, playbackCommandSeen }) => {
            if (!deferred) return;
            const { id, creatorId, epoch, revision } = deferred;
            if (room?.id !== id || room.creatorId !== creatorId || (room.playbackEpoch ?? 0) !== epoch ||
                room.playingNow?.id !== photoPlayingNowId || (room.latestPlaybackCommand?.kind === 'replay' &&
                room.latestPlaybackCommand.revision > revision)) {
                deferred = undefined;
                return;
            }
            if (hasPendingPlaybackCommand() || (room.latestPlaybackCommand &&
                room.latestPlaybackCommand.commandId !== playbackCommandSeen?.commandId)) return;
            deferred = undefined;
            publish(getTikTokPhotoImageIndex());
        });

        return () => {
            unsubscribe();
            setTikTokPhotoImageChangeHandler(null);
        };
    }, [isHostPlayer, photoPlayingNowId, isRoomSessionReady]);
}
