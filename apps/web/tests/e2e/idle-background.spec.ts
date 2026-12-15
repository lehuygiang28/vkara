import { expect, test, type Page } from '@playwright/test';
import type { ServerMessage } from '@vkara/room';

const PLAYLIST_ID = 'PLe2eIdleBackground01';
const PLAYLIST_URL = `https://www.youtube.com/playlist?list=${PLAYLIST_ID}`;
const ROOM_TIMEOUT = 120_000;
const PLAYER_TIMEOUT = 30_000;
const OVER_VIDEO = /\btv-idle-qr-zone--over-video\b/;
const FAKE_IFRAME = 'iframe[data-e2e-fake-yt]';
const ROUTES = ['/en', '/en/tv'] as const;
type HostRoute = (typeof ROUTES)[number];
type YouTubeMode = 'ok' | 'fail';

const fakeYouTubeApi = `
(() => {
    const PlayerState = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
    const noop = () => {};

    function Player(elementOrId, options) {
        const element = typeof elementOrId === 'string'
            ? document.getElementById(elementOrId)
            : elementOrId;
        const list = options.playerVars?.list ?? '';
        const iframe = document.createElement('iframe');
        iframe.src = 'about:blank';
        iframe.setAttribute('data-e2e-fake-yt', '');
        iframe.dataset.list = list;
        element.replaceWith(iframe);

        let state = PlayerState.UNSTARTED;
        let muted = options.playerVars?.mute === 1;
        let videoId = options.videoId ?? '';
        const player = {
            playVideo: () => { state = PlayerState.PLAYING; },
            pauseVideo: () => { state = PlayerState.PAUSED; },
            stopVideo: () => { state = PlayerState.ENDED; },
            seekTo: noop,
            loadVideoById: (video) => {
                videoId = typeof video === 'string' ? video : video.videoId;
                state = PlayerState.PLAYING;
            },
            cueVideoById: (video) => {
                videoId = typeof video === 'string' ? video : video.videoId;
                state = PlayerState.CUED;
            },
            mute: () => { muted = true; },
            unMute: () => { muted = false; },
            setVolume: noop,
            setPlaybackQuality: noop,
            setOption: noop,
            playVideoAt: noop,
            nextVideo: noop,
            previousVideo: noop,
            addEventListener: noop,
            removeEventListener: noop,
            setPlaybackRate: noop,
            isMuted: () => muted,
            getVolume: () => 100,
            getPlayerState: () => state,
            getCurrentTime: () => 0,
            getDuration: () => 120,
            getVideoLoadedFraction: () => 0,
            getPlaybackRate: () => 1,
            getAvailablePlaybackRates: () => [1],
            getAvailableQualityLevels: () => [],
            getPlaybackQuality: () => 'auto',
            getVideoData: () => ({ video_id: videoId }),
            getVideoUrl: () => '',
            getOptions: () => [],
            getOption: () => undefined,
            getPlaylist: () => list ? ['idle00000001', 'idle00000002'] : null,
            getPlaylistIndex: () => 0,
            getIframe: () => iframe,
            destroy: () => {
                // React dev mode remounts the player using the same container ref.
                iframe.replaceWith(element);
                iframe.remove();
            },
        };
        const proxy = new Proxy(player, {
            get(target, key) {
                // youtube-player resolves this object through a promise.
                if (typeof key !== 'string' || key === 'then') return undefined;
                return Object.hasOwn(target, key) ? target[key] : noop;
            },
        });

        setTimeout(() => {
            options.events.onReady({ target: proxy, data: null });
            if (list && window.__E2E_YT_MODE__ === 'fail') {
                const fail = (count) => {
                    if (!iframe.isConnected) return;
                    options.events.onError({ target: proxy, data: 150 });
                    document.documentElement.dataset.e2eYtErrors = String(count);
                };
                setTimeout(() => {
                    fail(1);
                    setTimeout(() => fail(2), 50);
                }, 50);
            } else {
                state = PlayerState.PLAYING;
                options.events.onStateChange({ target: proxy, data: state });
            }
        }, 0);

        return proxy;
    }

    window.YT = { PlayerState, Player };
    window.onYouTubeIframeAPIReady?.();
})();`;

async function installFakeYouTube(page: Page, playlistUrl: string | undefined, mode: YouTubeMode) {
    const blockedDomain =
        /(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com|ytimg\.com|googlevideo\.com|ggpht\.com|doubleclick\.(?:net|com))$/i;
    await page.route(
        (url) => blockedDomain.test(url.hostname),
        (route) => route.abort(),
    );
    await page.route('**/*youtube.com/iframe_api*', (route) =>
        route.fulfill({ contentType: 'application/javascript', body: fakeYouTubeApi }),
    );
    await page.addInitScript(
        ({ playlistUrl, mode }) => {
            Object.assign(window, { __E2E_YT_MODE__: mode });
            if (playlistUrl !== undefined) window.__VKARA_IDLE_PLAYLIST_URL__ = playlistUrl;
        },
        { playlistUrl, mode },
    );
}

async function seedTvPlayerLayout(page: Page) {
    await page.addInitScript(() => {
        if (window !== window.top) return;
        window.localStorage.setItem(
            'youtube-storage',
            JSON.stringify({
                state: {
                    layoutMode: 'player',
                    layoutModeSource: 'user',
                    currentTab: 'search',
                    tvSuppressAutoCreate: false,
                    room: null,
                    player: null,
                },
                version: 2,
            }),
        );
    });
}

async function openIdleRoom(
    page: Page,
    path: HostRoute,
    playlistUrl?: string,
    mode: YouTubeMode = 'ok',
) {
    await installFakeYouTube(page, playlistUrl, mode);
    if (path === '/en') await seedTvPlayerLayout(page);
    const announceSong = await routeRoomSocket(page);
    await page.goto(path, { waitUntil: 'domcontentloaded', timeout: ROOM_TIMEOUT });

    const roomCode = page.getByText(/^Room code: \d{4}$/);
    const qrWrapper = page
        .locator('div.absolute.inset-0.overscroll-y-contain')
        .filter({ has: roomCode });
    const roomLabel = qrWrapper.getByText(/^Room code: \d{4}$/);
    if (path === '/en/tv') {
        const create = page.getByText('Create new room', { exact: true });
        await expect(roomLabel.or(create).first()).toBeVisible({ timeout: ROOM_TIMEOUT });
        if (await create.isVisible()) {
            await expect(create.locator('..')).toHaveAttribute('data-focused', 'true', {
                timeout: PLAYER_TIMEOUT,
            });
            await page.keyboard.press('Enter');
        }
    }
    await expect(roomLabel).toBeVisible({ timeout: ROOM_TIMEOUT });

    return {
        announceSong,
        qrCanvas: qrWrapper.locator('.bg-white canvas:visible'),
        qrWrapper,
        background: page.getByTestId('idle-background-player'),
    };
}

async function routeRoomSocket(page: Page) {
    const apiPort = process.env.VKARA_E2E_API_PORT ?? '8100';
    type RoomUpdate = Extract<ServerMessage, { type: 'roomUpdate' }>;
    let announceSong: () => void = () => {
        throw new Error('Room WebSocket was not opened');
    };
    await page.routeWebSocket(`ws://127.0.0.1:${apiPort}/ws`, (browser) => {
        const api = browser.connectToServer();
        browser.onMessage((wire) => api.send(wire));
        let latestRoom: RoomUpdate['room'] | undefined;
        api.onMessage((wire) => {
            const message: ServerMessage = JSON.parse(String(wire));
            if (message.type === 'roomJoined' || message.type === 'roomUpdate') {
                latestRoom = message.room;
            }
            browser.send(wire);
        });

        announceSong = () => {
            if (!latestRoom) throw new Error('Room WebSocket did not receive a room snapshot');
            const update: RoomUpdate = {
                type: 'roomUpdate',
                room: {
                    ...latestRoom,
                    playingNow: {
                        id: 'karaoke0002',
                        title: 'Idle background test song',
                        url: 'https://www.youtube.com/watch?v=karaoke0002',
                        type: 'video',
                        duration: 120,
                        duration_formatted: '2:00',
                        uploadedAt: '',
                        views: 0,
                        channels: [{ name: 'Protocol test', verified: false }],
                        thumbnails: [],
                    },
                    isPlaying: true,
                    currentTime: 0,
                    videoQueue: [],
                    playbackEpoch: (latestRoom.playbackEpoch ?? 0) + 1,
                    latestPlaybackCommand: null,
                },
            };
            browser.send(JSON.stringify(update));
        };
    });
    return () => announceSong();
}

for (const path of ROUTES) {
    test.describe(path === '/en' ? '/ host' : '/tv host', () => {
        test.use({
            viewport:
                path === '/en/tv' ? { width: 1920, height: 1080 } : { width: 1280, height: 720 },
            serviceWorkers: 'block',
        });

        test('shows the configured playlist behind the idle QR', async ({ page }) => {
            const { background, qrCanvas, qrWrapper } = await openIdleRoom(
                page,
                path,
                PLAYLIST_URL,
            );

            await expect(background).toBeAttached();
            await expect(background).toHaveAttribute('aria-hidden', 'true');
            await expect(background).toHaveAttribute('inert', '');
            await expect(
                background.locator(`${FAKE_IFRAME}[data-list="${PLAYLIST_ID}"]`),
            ).toBeAttached({
                timeout: PLAYER_TIMEOUT,
            });
            await expect(qrCanvas).toBeVisible();
            await expect(qrWrapper).toHaveClass(OVER_VIDEO);
            await expect(qrWrapper).toHaveClass(/\bbg-transparent\b/);
            if (path === '/en/tv') {
                expect((await qrCanvas.boundingBox())?.width).toBeGreaterThanOrEqual(240);
            }
        });

        test('replaces the idle background with the song player when a song is added', async ({
            page,
        }) => {
            const { background, announceSong, qrWrapper } = await openIdleRoom(
                page,
                path,
                PLAYLIST_URL,
            );
            await expect(
                background.locator(`${FAKE_IFRAME}[data-list="${PLAYLIST_ID}"]`),
            ).toBeAttached({
                timeout: PLAYER_TIMEOUT,
            });
            await expect(qrWrapper).toHaveClass(OVER_VIDEO);

            announceSong();
            await expect(background).toHaveCount(0, { timeout: PLAYER_TIMEOUT });
            await expect(page.locator('.tv-idle-qr-zone--over-video')).toHaveCount(0);
            await expect(page.locator(`${FAKE_IFRAME}[data-list=""]`)).toBeAttached({
                timeout: PLAYER_TIMEOUT,
            });
        });

        test('keeps the idle QR opaque when no playlist is configured', async ({ page }) => {
            const { background, qrCanvas, qrWrapper } = await openIdleRoom(page, path);

            await expect(qrCanvas).toBeVisible();
            await expect(background).toHaveCount(0);
            await expect(page.locator(`${FAKE_IFRAME}[data-list^="PL"]`)).toHaveCount(0);
            await expect(qrWrapper).toHaveClass(/\bbg-background\b/);
            await expect(qrWrapper).not.toHaveClass(OVER_VIDEO);
        });

        test('restores the opaque idle QR after both playlist items fail', async ({ page }) => {
            const { background, qrCanvas, qrWrapper } = await openIdleRoom(
                page,
                path,
                PLAYLIST_URL,
                'fail',
            );

            await expect(page.locator('html')).toHaveAttribute('data-e2e-yt-errors', '2', {
                timeout: PLAYER_TIMEOUT,
            });
            await expect(background).toHaveCount(0, { timeout: PLAYER_TIMEOUT });
            await expect(qrCanvas).toBeVisible();
            await expect(qrWrapper).toHaveClass(/\bbg-background\b/);
            await expect(qrWrapper).not.toHaveClass(OVER_VIDEO);
        });
    });
}
