import { useCallback } from 'react';
import { ListPlus, MoveUp, Play } from 'lucide-react';

import { useScopedI18n } from '@/locales/client';
import type { YouTubeVideo } from '@vkara/youtube';
import { usePersonalizationStore } from '@/store/personalizationStore';
import { useYouTubeStore } from '@/store/youtubeStore';
import { usePlayerAction } from '@/hooks/use-player-action';
import { getOrCreateDeviceId } from '@/lib/device-id';
import { actorMayControlPlayback } from '@/lib/playback-authority';

import { VideoListActionBar } from './video-list-action-bar';
import type { VideoListActionHelpers } from './VideoList';
import { useCabinetSaveAction } from './use-cabinet-save-action';

export function useVideoSearchListActions() {
    const t = useScopedI18n('videoSearch');
    const recordEngagement = usePersonalizationStore((state) => state.recordEngagement);
    const { handlePlayVideoNow, handleAddVideoToQueue, handleAddVideoAndMoveToTop } =
        usePlayerAction();
    const room = useYouTubeStore((state) => state.room);
    const canControl = actorMayControlPlayback(room, getOrCreateDeviceId());
    const cabinetSaveAction = useCabinetSaveAction();

    return useCallback(
        (video: YouTubeVideo, { closeMenu }: VideoListActionHelpers) => (
            <VideoListActionBar
                actions={[
                    ...(canControl
                        ? [
                              {
                                  id: 'play',
                                  label: t('playNow'),
                                  buttonText: t('playNowShort'),
                                  icon: <Play />,
                                  tone: 'success' as const,
                                  onClick: () => {
                                      closeMenu();
                                      recordEngagement(video, 'play');
                                      handlePlayVideoNow(video);
                                  },
                              },
                          ]
                        : []),
                    {
                        id: 'queue',
                        label: t('addToQueue'),
                        buttonText: t('addToQueueShort'),
                        icon: <ListPlus />,
                        tone: 'outline',
                        className: 'ring-1 ring-inset ring-border/80 dark:ring-border',
                        onClick: () => {
                            closeMenu();
                            recordEngagement(video, 'queue');
                            handleAddVideoToQueue(video);
                        },
                    },
                    ...(canControl
                        ? [
                              {
                                  id: 'priority',
                                  label: t('addVideoAndMoveToTop'),
                                  buttonText: t('addVideoAndMoveToTopShort'),
                                  icon: <MoveUp />,
                                  tone: 'priority' as const,
                                  onClick: () => {
                                      closeMenu();
                                      recordEngagement(video, 'queue');
                                      handleAddVideoAndMoveToTop(video);
                                  },
                              },
                          ]
                        : []),
                    cabinetSaveAction(video, { closeMenu }),
                ]}
            />
        ),
        [
            t,
            canControl,
            recordEngagement,
            handlePlayVideoNow,
            handleAddVideoToQueue,
            handleAddVideoAndMoveToTop,
            cabinetSaveAction,
        ],
    );
}
