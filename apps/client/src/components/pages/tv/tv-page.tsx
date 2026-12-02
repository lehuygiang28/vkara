import { load } from '@/lib/load';
import { useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { pendingAutoPlayCandidate } from '@vkara/room';

import { useScopedI18n, useCurrentLocale } from '@/locales/client';
import { useYouTubeStore } from '@/store/youtubeStore';
import { useCountdownStore } from '@/store/countdownTimersStore';
import { useWebSocketStore } from '@/store/websocketStore';
import { useTvRouteBootstrap } from '@/hooks/use-tv-route-bootstrap';
import { useTvOverlayStack } from '@/hooks/use-tv-overlay-stack';
import { usePlaybackPositionSync } from '@/hooks/use-playback-position-sync';
import { useApplyUrlCommands } from '@/hooks/use-apply-url-commands';
import { seedTvFocus, TV_FOCUS_KEYS } from '@/lib/tv-spatial-nav';

import { TvSpatialRoot } from './tv-spatial-root';
import { TvPlayerHost } from './tv-player-host';
import { TvEmbedFocusGuard } from './tv-embed-focus-guard';
import { TvNextUpGate } from './tv-next-up-gate';

const ConnectionStatusToast = load(() =>
    import('@/components/connection-status-toast').then((m) => ({
        default: m.ConnectionStatusToast,
    })),
);

const TvLobby = load(() => import('./tv-lobby').then((m) => ({ default: m.TvLobby })));
const TvPlayerChrome = load(() =>
    import('./tv-player-chrome').then((m) => ({ default: m.TvPlayerChrome })),
);
const TvPlayerFixedQr = load(() =>
    import('./tv-player-fixed-qr').then((m) => ({ default: m.TvPlayerFixedQr })),
);
const TvSettingsPanel = load(() =>
    import('./tv-settings-panel').then((m) => ({ default: m.TvSettingsPanel })),
);

export default function TvPage() {
    useTvRouteBootstrap();
    useApplyUrlCommands();
    usePlaybackPositionSync();

    const tToast = useScopedI18n('toast');
    const locale = useCurrentLocale();
    const { roomId, roomPassword, playingNowId, showQRInPlayer, hasNextUp, tvSuppressAutoCreate } =
        useYouTubeStore(
            useShallow((s) => ({
                roomId: s.room?.id,
                roomPassword: s.room?.password,
                playingNowId: s.room?.playingNow?.id ?? null,
                showQRInPlayer: s.room?.showQRInPlayer ?? true,
                hasNextUp: Boolean(s.room?.videoQueue?.length || pendingAutoPlayCandidate(s.room)),
                tvSuppressAutoCreate: s.tvSuppressAutoCreate,
            })),
        );
    const shouldShowNextUp = useCountdownStore((s) => s.shouldShowTimer);

    const showLobby = !roomId && tvSuppressAutoCreate;
    const inRoom = Boolean(roomId) && !showLobby;
    const isPlayerActive = inRoom && Boolean(playingNowId);
    const nextUpVisible = isPlayerActive && shouldShowNextUp && hasNextUp;

    const {
        controlsVisible,
        settingsOpen,
        queueExpanded,
        revealControls,
        openSettings,
        focusQueue,
        collapseQueue,
        closeSettings,
        hideControls,
    } = useTvOverlayStack({
        controlsEnabled: isPlayerActive && !nextUpVisible,
        idleFocusKey: inRoom && !isPlayerActive ? TV_FOCUS_KEYS.idleQr : undefined,
        settingsCloseFocusKey: showLobby
            ? TV_FOCUS_KEYS.lobbyCreate
            : isPlayerActive
              ? TV_FOCUS_KEYS.ctrlPlayPause
              : TV_FOCUS_KEYS.idleQr,
        isNextUpVisible: nextUpVisible,
    });

    const isIdleScreen = inRoom && !isPlayerActive && !settingsOpen;
    /** Keep spatial tree mounted during playback so first D-pad reveal can focus immediately. */
    const chromeMounted = isPlayerActive && !nextUpVisible;

    useEffect(() => {
        let prevLastMessage = useWebSocketStore.getState().lastMessage;
        return useWebSocketStore.subscribe((state) => {
            if (state.lastMessage === prevLastMessage) {
                return;
            }
            prevLastMessage = state.lastMessage;
            if (!state.lastMessage) {
                return;
            }
            useYouTubeStore
                .getState()
                .handleServerMessage(state.lastMessage, tToast, { isTvLayout: true });
        });
    }, [tToast]);

    useEffect(() => {
        if (!isPlayerActive) {
            return;
        }
        void import('./tv-player-chrome');
        void import('./tv-player-fixed-qr');
    }, [isPlayerActive]);

    useEffect(() => {
        if (!showLobby) {
            return;
        }

        hideControls();
        closeSettings();

        seedTvFocus(TV_FOCUS_KEYS.lobbyCreate);
    }, [showLobby, hideControls, closeSettings]);

    useEffect(() => {
        if (!isIdleScreen) {
            return;
        }

        seedTvFocus(TV_FOCUS_KEYS.idleQr);
    }, [isIdleScreen]);

    useEffect(() => {
        if (isPlayerActive) {
            return;
        }

        hideControls();
    }, [isPlayerActive, hideControls]);

    return (
        <TvSpatialRoot>
            <div className="relative h-dvh-screen w-full overflow-hidden bg-zinc-950 text-zinc-100">
                <ConnectionStatusToast />
                <main className="relative h-full w-full overflow-hidden">
                    {showLobby ? (
                        <TvLobby />
                    ) : (
                        <>
                            <TvPlayerHost onOpenSettingsAction={openSettings} />

                            {isPlayerActive && playingNowId ? (
                                <TvEmbedFocusGuard
                                    controlsVisible={controlsVisible && !nextUpVisible}
                                />
                            ) : null}

                            {isPlayerActive ? <TvNextUpGate /> : null}

                            {playingNowId && showQRInPlayer && roomId && !nextUpVisible ? (
                                <TvPlayerFixedQr
                                    roomId={roomId}
                                    roomPassword={roomPassword}
                                    locale={locale}
                                    expanded={controlsVisible && !settingsOpen}
                                    onOpenSettingsAction={openSettings}
                                />
                            ) : null}

                            {chromeMounted ? (
                                <TvPlayerChrome
                                    visible={controlsVisible}
                                    settingsOpen={settingsOpen}
                                    queueExpanded={queueExpanded}
                                    onRevealAction={revealControls}
                                    onQueueFocusAction={focusQueue}
                                    onQueueCollapseAction={collapseQueue}
                                    onOpenSettingsAction={openSettings}
                                    onCloseSettingsAction={closeSettings}
                                />
                            ) : settingsOpen ? (
                                <TvSettingsPanel onCloseAction={closeSettings} />
                            ) : null}

                            {!controlsVisible && playingNowId ? (
                                <div
                                    className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-28 bg-gradient-to-t from-black/60 to-transparent"
                                    aria-hidden
                                />
                            ) : null}
                        </>
                    )}
                </main>
            </div>
        </TvSpatialRoot>
    );
}
