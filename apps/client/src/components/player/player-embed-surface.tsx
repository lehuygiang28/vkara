import { load } from '@/lib/load';
import { memo } from 'react';

import type { RawClientMessage } from '@vkara/room';
import type { YouTubeVideo } from '@vkara/youtube';
import { isTikTokPlayback } from '@/lib/active-playback';
import { cn } from '@/lib/utils';
import { broadcastTikTokPauseToRoom, isPlayerPageHidden } from '@/lib/tiktok-room-playback';
import { markServerPlaybackCommand } from '@/lib/youtube-playback-sync';
import { getOrCreateDeviceId } from '@/lib/device-id';
import { actorMayControlPlayback } from '@/lib/playback-authority';
import { useYouTubeStore } from '@/store/youtubeStore';
import type { YouTubeStoreLayoutMode } from '@/store/youtubeStore';

const YoutubeTvEmbed = load(() =>
    import('./youtube-tv-embed').then((mod) => mod.YoutubeTvEmbed),
);

const TikTokTvEmbed = load(() => import('./tiktok-tv-embed').then((mod) => mod.TikTokTvEmbed));

type PlayerEmbedSurfaceProps = {
    playingNowId: string;
    isPhotoPost: boolean;
    isLive: boolean;
    effectiveLayoutMode: YouTubeStoreLayoutMode;
    roomId: string | undefined;
    roomIsPlaying: boolean;
    currentTime: number;
    volume: number;
    captionsEnabled: boolean;
    youtubeEmbedMounted: boolean;
    embedSeedVideoId: string | null;
    isTikTokNow: boolean;
    onYoutubeReadyAction: (event: YT.PlayerEvent) => void;
    onYoutubeStateChangeAction: (event: YT.PlayerEvent) => void;
    onYoutubeErrorAction: (event: YT.OnErrorEvent) => void;
    onEndedAction: () => void;
    onSkipUnplayableAction: (videoId: string) => void;
    setIsPlaying: (isPlaying: boolean) => void;
    ensureConnectedAndSend: (message: RawClientMessage) => void;
    /** Dedicated `/tv` route always uses TV embed chrome. */
    embedVariant?: 'tv' | 'laptop';
};

function PlayerEmbedSurface({
    playingNowId,
    isPhotoPost,
    isLive,
    effectiveLayoutMode,
    roomId,
    roomIsPlaying,
    currentTime,
    volume,
    captionsEnabled,
    youtubeEmbedMounted,
    embedSeedVideoId,
    isTikTokNow,
    onYoutubeReadyAction,
    onYoutubeStateChangeAction,
    onYoutubeErrorAction,
    onEndedAction,
    onSkipUnplayableAction,
    setIsPlaying,
    ensureConnectedAndSend,
    embedVariant,
}: PlayerEmbedSurfaceProps) {
    const variant = embedVariant ?? (effectiveLayoutMode === 'both' ? 'laptop' : 'tv');
    const lockIframePointer = embedVariant === 'tv';

    return (
        <>
            {youtubeEmbedMounted ? (
                <div
                    className={
                        isTikTokNow
                            ? 'pointer-events-none absolute inset-0 hidden'
                            : cn(
                                  'absolute inset-0',
                                  lockIframePointer &&
                                      'pointer-events-none [&_iframe]:pointer-events-none',
                              )
                    }
                    aria-hidden={isTikTokNow}
                >
                    <YoutubeTvEmbed
                        videoId={embedSeedVideoId ?? playingNowId}
                        autoplay={roomIsPlaying}
                        onReadyAction={onYoutubeReadyAction}
                        onStateChangeAction={onYoutubeStateChangeAction}
                        onErrorAction={onYoutubeErrorAction}
                        className="absolute inset-0"
                        variant={variant}
                        lockPointerEvents={lockIframePointer}
                    />
                </div>
            ) : null}
            {isTikTokNow ? (
                <TikTokTvEmbed
                    key={`tiktok-${playingNowId}-${captionsEnabled ? 'cc' : 'no-cc'}`}
                    videoId={playingNowId}
                    autoplay={roomIsPlaying}
                    closedCaption={captionsEnabled}
                    isPhotoPost={isPhotoPost}
                    startSeconds={currentTime}
                    volume={volume}
                    className={cn(
                        'absolute inset-0',
                        lockIframePointer && 'pointer-events-none [&_iframe]:pointer-events-none',
                    )}
                    onPlayingChangeAction={({ playing, pausedWhileHidden }) => {
                        if (effectiveLayoutMode === 'remote' || !roomId) {
                            return;
                        }

                        if (!playing) {
                            const { room } = useYouTubeStore.getState();
                            if (!room?.isPlaying) {
                                return;
                            }

                            broadcastTikTokPauseToRoom({
                                videoId: playingNowId,
                                ensureConnectedAndSend,
                                resumeWhenVisible: pausedWhileHidden === true,
                            });
                            return;
                        }

                        if (isPlayerPageHidden()) {
                            return;
                        }

                        const serverPlaying = useYouTubeStore.getState().room?.isPlaying ?? false;
                        if (
                            !serverPlaying &&
                            actorMayControlPlayback(
                                useYouTubeStore.getState().room,
                                getOrCreateDeviceId(),
                            )
                        ) {
                            markServerPlaybackCommand();
                            ensureConnectedAndSend({ type: 'play' });
                            setIsPlaying(true);
                        }
                    }}
                    onEndedAction={() => {
                        if (!isLive) {
                            onEndedAction();
                        }
                    }}
                    onPlayerErrorAction={() => {
                        onSkipUnplayableAction(playingNowId);
                    }}
                />
            ) : null}
        </>
    );
}

export const PlayerEmbedSurfaceMemo = memo(PlayerEmbedSurface);

export function shouldMountYoutubeEmbed({
    video,
}: {
    video: YouTubeVideo | null | undefined;
}): boolean {
    return Boolean(video && !isTikTokPlayback({ video }));
}
