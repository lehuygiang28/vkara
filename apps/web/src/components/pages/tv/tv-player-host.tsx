'use client';

import dynamic from 'next/dynamic';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { type CaptionTrack, DEFAULT_CAPTION_LANGUAGE } from '@vkara/youtube';
import { needsPlaybackSeekCorrection, observePlayback } from '@vkara/room';
import { isTikTokPhotoPost, isVideoLive } from '@vkara/tiktok';
import { useCurrentLocale } from '@/locales/client';
import { useCountdownStore } from '@/store/countdownTimersStore';
import { useTikTokHiddenPlayGuard } from '@/hooks/use-tiktok-hidden-play-guard';
import { useTikTokPhotoIndexSync } from '@/hooks/use-tiktok-photo-index-sync';
import { usePublishAutoPlayCandidate } from '@/hooks/use-publish-auto-play-candidate';
import { ensureConnectedAndSend } from '@/lib/ensure-ws-send';
import { useSongEndOnEmptyQueue } from '@/lib/song-end-advance';
import {
    applyYoutubeCaptions,
    listYoutubeCaptionTracks,
    scheduleCaptionTrackSync,
} from '@/lib/youtube-captions';
import { applyPlaybackIntent, isTikTokPlayback } from '@/lib/active-playback';
import {
    applyPreferredPlaybackQuality,
    applyRoomPlaybackToPlayer,
    clearPlaybackBroadcastSuppression,
    isPlayerActuallyPlaying,
    isYoutubePlaybackIntentState,
    isYoutubePlayerUsable,
    loadTrackOnPlayer,
    shouldSuppressPlaybackBroadcast,
    markServerPlaybackCommand,
} from '@/lib/youtube-playback-sync';
import { useYouTubeStore } from '@/store/youtubeStore';
import {
    IDLE_SOUND_FOCUS_KEY,
    IdleBackgroundPlayer,
    selectIdleBackgroundSettings,
    useIdleBackground,
    useIdleOverlayAutoHide,
} from '@/components/player/idle-background';
import { PlayerEmbedSurfaceMemo } from '@/components/player/player-embed-surface';
import { TV_FOCUS_KEYS } from '@/lib/tv-spatial-nav';

const TvPlayerQrZone = dynamic(
    () => import('@/components/pages/youtube/TvPlayerQrZone').then((m) => m.TvPlayerQrZone),
    { ssr: false },
);
const EMPTY_CAPTION_TRACKS: CaptionTrack[] = [];

type TvPlayerHostProps = {
    onOpenSettingsAction: () => void;
};

function TvPlayerHostInner({ onOpenSettingsAction }: TvPlayerHostProps) {
    useTikTokHiddenPlayGuard();
    useTikTokPhotoIndexSync();
    usePublishAutoPlayCandidate();

    const {
        playingNow,
        roomId,
        roomPassword,
        roomIsPlaying,
        showQRInPlayer,
        captionsEnabled,
        captionsLanguage,
        captionTracks,
        captionTracksVideoId,
        volume,
        setPlayer,
        setVolume,
        setIsPlaying,
    } = useYouTubeStore(
        useShallow((s) => ({
            playingNow: s.room?.playingNow,
            roomId: s.room?.id,
            roomPassword: s.room?.password,
            roomIsPlaying: s.room?.isPlaying ?? false,
            showQRInPlayer: s.room?.showQRInPlayer ?? true,
            captionsEnabled: s.room?.captionsEnabled ?? false,
            captionsLanguage: s.room?.captionsLanguage ?? DEFAULT_CAPTION_LANGUAGE,
            captionTracks: s.room?.captionTracks ?? EMPTY_CAPTION_TRACKS,
            captionTracksVideoId: s.room?.captionTracksVideoId,
            volume: s.volume,
            setPlayer: s.setPlayer,
            setVolume: s.setVolume,
            setIsPlaying: s.setIsPlaying,
        })),
    );

    const tiktokCurrentTime = useYouTubeStore((s) => {
        const video = s.room?.playingNow;
        if (!video || !isTikTokPlayback({ video })) {
            return 0;
        }
        return s.room?.currentTime ?? 0;
    });

    const locale = useCurrentLocale();

    const skippedUnplayableRef = useRef<string | null>(null);
    const captionSyncCleanupRef = useRef<(() => void) | null>(null);
    const prevPlayingNowIdRef = useRef<string | null>(null);
    const embedSeedVideoIdRef = useRef<string | null>(null);
    const [youtubeEmbedMounted, setYoutubeEmbedMounted] = useState(false);

    const isTvIdle = Boolean(roomId && !playingNow);
    const idleSettings = useYouTubeStore(useShallow(selectIdleBackgroundSettings));
    const idleBackground = useIdleBackground(isTvIdle, idleSettings);
    const { hidden } = useIdleOverlayAutoHide(idleBackground.playing, idleBackground.timeoutMs);
    const playingNowId = playingNow?.id;
    const isTikTokNow = isTikTokPlayback({ video: playingNow });

    useEffect(() => {
        useCountdownStore.getState().reset();
    }, [playingNowId]);
    useSongEndOnEmptyQueue();

    useEffect(() => {
        skippedUnplayableRef.current = null;
        return () => {
            captionSyncCleanupRef.current?.();
            captionSyncCleanupRef.current = null;
        };
    }, [playingNowId]);

    useEffect(() => {
        if (!roomId || !playingNowId) {
            return;
        }
        if (isTikTokNow) {
            applyPlaybackIntent({
                video: playingNow,
                youtubePlayer: null,
                isPlaying: roomIsPlaying,
            });
            return;
        }
        const seedId = embedSeedVideoIdRef.current;
        if (seedId && playingNowId !== seedId) {
            return;
        }
        const player = useYouTubeStore.getState().player;
        if (!isYoutubePlayerUsable(player)) {
            return;
        }
        applyPlaybackIntent({
            video: playingNow,
            youtubePlayer: player,
            isPlaying: roomIsPlaying,
        });
    }, [roomId, playingNowId, roomIsPlaying, isTikTokNow, playingNow]);

    const syncCaptionTracksFromPlayer = useCallback((player: YT.Player) => {
        const currentRoom = useYouTubeStore.getState().room;
        const videoId = currentRoom?.playingNow?.id;
        if (!currentRoom?.id || !videoId || isTikTokPlayback({ video: currentRoom.playingNow })) {
            return;
        }

        const tracks = listYoutubeCaptionTracks(player);
        ensureConnectedAndSend({
            type: 'syncCaptionTracks',
            videoId,
            tracks,
        });
    }, []);

    const applyTrackToPlayer = useCallback(
        (player: YT.Player, videoId: string) => {
            const currentRoom = useYouTubeStore.getState().room;
            const shouldPlay = currentRoom?.isPlaying ?? false;
            loadTrackOnPlayer(player, videoId, shouldPlay);
            applyPreferredPlaybackQuality(player);
            applyYoutubeCaptions(player, {
                enabled: currentRoom?.captionsEnabled ?? false,
                languageCode: currentRoom?.captionsLanguage ?? DEFAULT_CAPTION_LANGUAGE,
                tracks: currentRoom?.captionTracks ?? [],
            });
            captionSyncCleanupRef.current?.();
            captionSyncCleanupRef.current = scheduleCaptionTrackSync(
                player,
                syncCaptionTracksFromPlayer,
            );
            applyRoomPlaybackToPlayer(player, shouldPlay);
        },
        [syncCaptionTracksFromPlayer],
    );

    useEffect(() => {
        if (!playingNowId) {
            embedSeedVideoIdRef.current = null;
            prevPlayingNowIdRef.current = null;
            setYoutubeEmbedMounted(false);
            setPlayer(null);
            return;
        }

        if (isTikTokNow) {
            prevPlayingNowIdRef.current = playingNowId;
            return;
        }

        if (!youtubeEmbedMounted) {
            embedSeedVideoIdRef.current = playingNowId;
            prevPlayingNowIdRef.current = playingNowId;
            setYoutubeEmbedMounted(true);
            return;
        }

        const prevId = prevPlayingNowIdRef.current;
        prevPlayingNowIdRef.current = playingNowId;

        if (!prevId || prevId === playingNowId) {
            return;
        }

        const player = useYouTubeStore.getState().player;
        if (!isYoutubePlayerUsable(player)) {
            return;
        }

        applyTrackToPlayer(player, playingNowId);
    }, [playingNowId, isTikTokNow, youtubeEmbedMounted, applyTrackToPlayer, setPlayer]);

    useEffect(() => {
        if (!isTikTokNow || !youtubeEmbedMounted) {
            return;
        }

        const player = useYouTubeStore.getState().player;
        if (isYoutubePlayerUsable(player)) {
            applyRoomPlaybackToPlayer(player, false);
        }
    }, [isTikTokNow, youtubeEmbedMounted]);

    useEffect(() => {
        const player = useYouTubeStore.getState().player;
        if (!isYoutubePlayerUsable(player)) {
            return;
        }
        applyYoutubeCaptions(player, {
            enabled: captionsEnabled,
            languageCode: captionsLanguage,
            tracks: captionTracks,
        });
    }, [captionsEnabled, captionsLanguage, captionTracks, captionTracksVideoId]);

    const onPlayerReady = useCallback(
        (event: YT.PlayerEvent) => {
            setPlayer(event.target);
            const { room: currentRoom, volume: storedVolume } = useYouTubeStore.getState();
            const currentVideo = currentRoom?.playingNow;
            if (isTikTokPlayback({ video: currentVideo })) {
                applyRoomPlaybackToPlayer(event.target, false);
                return;
            }
            if (currentVideo && currentVideo.id !== embedSeedVideoIdRef.current) {
                loadTrackOnPlayer(event.target, currentVideo.id, currentRoom.isPlaying);
            }
            const targetVolume = Math.min(100, Math.max(0, currentRoom?.volume ?? storedVolume));
            event.target.setVolume(targetVolume);
            applyPreferredPlaybackQuality(event.target);
            applyYoutubeCaptions(event.target, {
                enabled: currentRoom?.captionsEnabled ?? false,
                languageCode: currentRoom?.captionsLanguage ?? DEFAULT_CAPTION_LANGUAGE,
                tracks: currentRoom?.captionTracks ?? [],
            });
            captionSyncCleanupRef.current?.();
            captionSyncCleanupRef.current = scheduleCaptionTrackSync(
                event.target,
                syncCaptionTracksFromPlayer,
            );
            if (targetVolume !== storedVolume) {
                setVolume(targetVolume);
            }

            const serverTime = currentRoom?.currentTime ?? 0;
            if (
                !useYouTubeStore.getState().recoverPlaybackCommand() &&
                currentRoom?.playingNow &&
                serverTime > 0 &&
                needsPlaybackSeekCorrection(event.target.getCurrentTime(), serverTime)
            ) {
                markServerPlaybackCommand();
                event.target.seekTo(serverTime, true);
            }

            if (currentRoom?.playingNow) {
                applyRoomPlaybackToPlayer(event.target, currentRoom.isPlaying ?? false);
            }
        },
        [setPlayer, setVolume, syncCaptionTracksFromPlayer],
    );

    const onPlayerStateChange = useCallback(
        (event: YT.PlayerEvent) => {
            const currentRoom = useYouTubeStore.getState().room;
            if (
                !currentRoom ||
                currentRoom.id !== roomId ||
                isTikTokPlayback({ video: currentRoom.playingNow })
            ) {
                return;
            }
            const playerState = event.target.getPlayerState();

            if (!shouldSuppressPlaybackBroadcast()) {
                const serverPlaying = currentRoom.isPlaying;

                if (isYoutubePlaybackIntentState(playerState)) {
                    const playing = playerState === YT.PlayerState.PLAYING;
                    if (serverPlaying !== playing) {
                        ensureConnectedAndSend(
                            playing
                                ? { type: 'play' }
                                : { type: 'pause', observation: observePlayback(currentRoom) },
                        );
                    }
                    setIsPlaying(playing);
                } else if (isPlayerActuallyPlaying(event.target) !== serverPlaying) {
                    const playing = isPlayerActuallyPlaying(event.target);
                    if (playing) {
                        ensureConnectedAndSend({ type: 'play' });
                    } else {
                        ensureConnectedAndSend({
                            type: 'pause',
                            observation: observePlayback(currentRoom),
                        });
                    }
                    setIsPlaying(playing);
                }
            }

            if (playerState === YT.PlayerState.PLAYING || playerState === YT.PlayerState.CUED) {
                syncCaptionTracksFromPlayer(event.target);
            }

            if (playerState === YT.PlayerState.PLAYING) {
                clearPlaybackBroadcastSuppression();
                applyPreferredPlaybackQuality(event.target);
                useCountdownStore.getState().cancelCountdown();
            }

            if (playerState === YT.PlayerState.ENDED) {
                const current = useYouTubeStore.getState().room?.playingNow;
                if (!current || isVideoLive({ video: current })) {
                    return;
                }
                useCountdownStore.getState().setShouldShowTimer(true);
            }
        },
        [roomId, setIsPlaying, syncCaptionTracksFromPlayer],
    );

    const onPlayerError = useCallback(
        (event: YT.OnErrorEvent) => {
            const errorCode = event.data;
            const isEmbedBlocked = errorCode === 101 || errorCode === 150;
            const isMissingOrBroken = errorCode === 100 || errorCode === 5 || errorCode === 2;

            if (!isEmbedBlocked && !isMissingOrBroken) {
                return;
            }

            const currentVideo = useYouTubeStore.getState().room?.playingNow;
            if (!currentVideo?.id || !roomId || isTikTokPlayback({ video: currentVideo })) {
                return;
            }
            const currentVideoId = currentVideo.id;

            if (skippedUnplayableRef.current === currentVideoId) {
                return;
            }
            skippedUnplayableRef.current = currentVideoId;

            ensureConnectedAndSend({ type: 'skipUnplayableVideo', videoId: currentVideoId });
        },
        [roomId],
    );

    const handleEmbedEnded = useCallback(() => {
        const current = useYouTubeStore.getState().room?.playingNow;
        if (!current) {
            return;
        }
        useCountdownStore.getState().setShouldShowTimer(true);
    }, []);

    const handleSkipUnplayable = useCallback(
        (videoId: string) => {
            if (!roomId) {
                return;
            }
            if (skippedUnplayableRef.current === videoId) {
                return;
            }
            skippedUnplayableRef.current = videoId;
            ensureConnectedAndSend({ type: 'skipUnplayableVideo', videoId });
        },
        [roomId],
    );

    return (
        <div className="tv-fill bg-black">
            {playingNowId ? (
                <PlayerEmbedSurfaceMemo
                    playingNowId={playingNowId}
                    isPhotoPost={isTikTokPhotoPost({ video: playingNow })}
                    isLive={isVideoLive({ video: playingNow })}
                    effectiveLayoutMode="player"
                    roomId={roomId}
                    roomIsPlaying={roomIsPlaying}
                    currentTime={tiktokCurrentTime}
                    volume={volume}
                    captionsEnabled={captionsEnabled}
                    youtubeEmbedMounted={youtubeEmbedMounted}
                    embedSeedVideoId={embedSeedVideoIdRef.current}
                    isTikTokNow={isTikTokNow}
                    onYoutubeReadyAction={onPlayerReady}
                    onYoutubeStateChangeAction={onPlayerStateChange}
                    onYoutubeErrorAction={onPlayerError}
                    onEndedAction={handleEmbedEnded}
                    onSkipUnplayableAction={handleSkipUnplayable}
                    setIsPlaying={setIsPlaying}
                    ensureConnectedAndSend={ensureConnectedAndSend}
                    embedVariant="tv"
                />
            ) : (
                <div className="tv-fill bg-[#0f0f0f]" aria-hidden />
            )}

            {idleBackground.active ? (
                <IdleBackgroundPlayer
                    source={idleBackground.source}
                    onFailure={idleBackground.onFailure}
                    onPlaying={idleBackground.onPlaying}
                    muted={idleBackground.muted}
                    shuffle={idleBackground.shuffle}
                    startAtSeconds={idleBackground.startAtSeconds}
                />
            ) : null}

            {isTvIdle && roomId ? (
                <TvPlayerQrZone
                    roomId={roomId}
                    roomPassword={roomPassword}
                    locale={locale}
                    showQR={showQRInPlayer}
                    isIdle
                    transparentBackground={idleBackground.active}
                    overlayHidden={hidden}
                    soundToggle={
                        idleBackground.active
                            ? {
                                  muted: idleBackground.muted,
                                  onToggle: idleBackground.toggleMuted,
                                  focusKey: IDLE_SOUND_FOCUS_KEY,
                              }
                            : undefined
                    }
                    disableLayoutMorph
                    spatialFocusKey={TV_FOCUS_KEYS.idleQr}
                    spatialFocusOnMount
                    onOpenSettingsAction={onOpenSettingsAction}
                />
            ) : null}
        </div>
    );
}

export const TvPlayerHost = memo(TvPlayerHostInner);
