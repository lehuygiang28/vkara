import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import type { RawClientMessage, ServerMessage } from '@vkara/room';

import type { IdleSource } from '@/components/player/idle-background/idle-source';

const API_PORT = process.env.VKARA_E2E_API_PORT ?? '8100';
const PLAYLIST_ID = 'PLRifuE5ieefo';
const ROOM_TIMEOUT = 120_000;
const PLAYER_TIMEOUT = 30_000;
const IDLE_TIMEOUT = 5 * 60_000;
const IDLE_SOUND_KEY = 'vkara:idleBgMuted';
const OVER_VIDEO = /\btv-idle-qr-zone--over-video\b/;
const FAKE_IFRAME = 'iframe[data-e2e-fake-yt]';
const ROUTES = ['/en', '/en/tv'] as const;
type HostRoute = (typeof ROUTES)[number];
type YouTubeMode = 'ok' | 'fail' | 'fail-first-item';

const fakeYouTubeApi = `
(() => {
    const PlayerState = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
    const noop = () => {};

    function Player(elementOrId, options) {
        const element = typeof elementOrId === 'string'
            ? document.getElementById(elementOrId)
            : elementOrId;
        const list = options.playerVars?.list ?? '';
        const playlist = options.playerVars?.playlist ?? '';
        let videoId = options.videoId ?? '';
        let playlistIndex = 0;
        const seeks = [];
        const playlistIds = list
            ? ['idle00000001', 'idle00000002']
            : playlist ? [videoId, ...playlist.split(',')] : null;
        const iframe = document.createElement('iframe');
        iframe.src = 'about:blank';
        iframe.setAttribute('data-e2e-fake-yt', '');
        iframe.dataset.list = list;
        iframe.dataset.videoid = videoId;
        iframe.dataset.playlist = playlist;
        element.replaceWith(iframe);

        let state = PlayerState.UNSTARTED;
        let muted = options.playerVars?.mute === 1;
        const audioCalls = [];
        let unmuteCalls = 0;
        iframe.dataset.muted = String(muted);
        iframe.dataset.initialMuted = String(muted);
        iframe.dataset.unmuteCalls = '0';
        function setState(next) {
            state = next;
            iframe.dataset.playing = String(state === PlayerState.PLAYING);
        }
        function recordAudioCall(call) {
            audioCalls.push(call);
            iframe.dataset.audioCalls = audioCalls.join(',');
            iframe.dataset.muted = String(muted);
        }
        const player = {
            playVideo: () => setState(PlayerState.PLAYING),
            pauseVideo: () => setState(PlayerState.PAUSED),
            stopVideo: () => setState(PlayerState.ENDED),
            seekTo: (seconds) => {
                seeks.push(seconds);
                iframe.dataset.seeks = seeks.join(',');
                window.__e2eSeeks = [...(window.__e2eSeeks ?? []), seconds];
            },
            loadVideoById: (video) => {
                videoId = typeof video === 'string' ? video : video.videoId;
                setState(PlayerState.PLAYING);
            },
            cueVideoById: (video) => {
                videoId = typeof video === 'string' ? video : video.videoId;
                setState(PlayerState.CUED);
            },
            mute: () => {
                muted = true;
                recordAudioCall('mute');
            },
            unMute: () => {
                if (!window.__E2E_YT_BLOCK_UNMUTE__) muted = false;
                iframe.dataset.unmuteCalls = String(++unmuteCalls);
                recordAudioCall('unMute');
            },
            setVolume: noop,
            setPlaybackQuality: noop,
            setOption: noop,
            playVideoAt: (index) => {
                playlistIndex = index;
                iframe.dataset.plays = [...(iframe.dataset.plays ? iframe.dataset.plays.split(',') : []), index].join(',');
                // A failing playlist never reaches PLAYING on the next item.
                if (window.__E2E_YT_MODE__ === 'fail') return;
                if (failFirstItem()) return;
                setState(PlayerState.PLAYING);
                setTimeout(() => options.events.onStateChange({ target: proxy, data: PlayerState.PLAYING }), 0);
            },
            nextVideo: noop,
            previousVideo: noop,
            addEventListener: noop,
            removeEventListener: noop,
            setPlaybackRate: noop,
            isMuted: () => muted,
            getVolume: () => 100,
            getPlayerState: () => state,
            getCurrentTime: () => 0,
            getDuration: () => Number(window.__E2E_YT_DURATION__ ?? 120),
            getVideoLoadedFraction: () => 0,
            getPlaybackRate: () => 1,
            getAvailablePlaybackRates: () => [1],
            getAvailableQualityLevels: () => [],
            getPlaybackQuality: () => 'auto',
            getVideoData: () => ({ video_id: videoId }),
            getVideoUrl: () => '',
            getOptions: () => [],
            getOption: () => undefined,
            getPlaylist: () => playlistIds,
            getPlaylistIndex: () => playlistIndex,
            getIframe: () => iframe,
            destroy: () => {
                // React dev mode remounts the player using the same container ref.
                iframe.replaceWith(element);
                iframe.remove();
            },
        };
        iframe.dataset.seeks = '';
        window.__e2eIdleEndVideo__ = () => {
            options.events.onStateChange({ target: proxy, data: PlayerState.ENDED });
        };

        function failFirstItem() {
            if (window.__E2E_YT_MODE__ !== 'fail-first-item' || !playlistIds || playlistIndex !== 0) return false;
            setTimeout(() => {
                if (!iframe.isConnected) return;
                options.events.onError({ target: proxy, data: 150 });
                const root = document.documentElement;
                root.dataset.e2eYtErrors = String(Number(root.dataset.e2eYtErrors ?? 0) + 1);
            }, 0);
            return true;
        }

        const proxy = new Proxy(player, {
            get(target, key) {
                // youtube-player resolves this object through a promise.
                if (typeof key !== 'string' || key === 'then') return undefined;
                return Object.hasOwn(target, key) ? target[key] : noop;
            },
        });

        setTimeout(() => {
            options.events.onReady({ target: proxy, data: null });
            if (playlistIds && window.__E2E_YT_MODE__ === 'fail') {
                const fail = (count) => {
                    if (!iframe.isConnected) return;
                    options.events.onError({ target: proxy, data: 150 });
                    document.documentElement.dataset.e2eYtErrors = String(count);
                    if (count < playlistIds.length) setTimeout(() => fail(count + 1), 50);
                };
                setTimeout(() => fail(1), 50);
            } else if (!failFirstItem()) {
                setState(PlayerState.PLAYING);
                options.events.onStateChange({ target: proxy, data: state });
            }
        }, 0);

        return proxy;
    }

    window.YT = { PlayerState, Player };
    window.onYouTubeIframeAPIReady?.();
})();`;

function isApiConfig(url: URL) {
    return url.port === API_PORT && url.pathname === '/config';
}

async function stubApiConfig(page: Page, idlePlaylist: IdleSource | null, status = 200) {
    await page.route(isApiConfig, (route) => {
        const headers = { 'access-control-allow-origin': '*' };
        if (route.request().method() === 'OPTIONS') {
            return route.fulfill({
                status: 204,
                headers: {
                    ...headers,
                    'access-control-allow-methods': 'GET',
                    'access-control-allow-headers': 'Accept',
                },
            });
        }
        return route.fulfill({
            status,
            contentType: 'application/json',
            headers,
            body: JSON.stringify({ experimentsEnabled: false, idlePlaylist }),
        });
    });
}

async function installFakeYouTube(page: Page, mode: YouTubeMode) {
    const blockedDomain =
        /(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com|ytimg\.com|googlevideo\.com|ggpht\.com|doubleclick\.(?:net|com))$/i;
    await page.route(
        (url) => blockedDomain.test(url.hostname),
        (route) => route.abort(),
    );
    await page.route('**/*youtube.com/iframe_api*', (route) =>
        route.fulfill({ contentType: 'application/javascript', body: fakeYouTubeApi }),
    );
    await page.addInitScript((mode) => Object.assign(window, { __E2E_YT_MODE__: mode }), mode);
}

async function seedLayout(page: Page, layoutMode: 'player' | 'remote') {
    await page.addInitScript((layoutMode) => {
        if (window !== window.top) return;
        window.localStorage.setItem(
            'youtube-storage',
            JSON.stringify({
                state: {
                    layoutMode,
                    layoutModeSource: 'user',
                    currentTab: 'search',
                    tvSuppressAutoCreate: false,
                    room: null,
                    player: null,
                },
                version: 2,
            }),
        );
    }, layoutMode);
}

async function openIdleRoom(
    page: Page,
    path: HostRoute,
    mode: YouTubeMode = 'ok',
    finishedMessages?: RawClientMessage[],
) {
    await installFakeYouTube(page, mode);
    if (path === '/en') await seedLayout(page, 'player');
    const announceSong = await routeRoomSocket(page, finishedMessages);
    await page.goto(path, { waitUntil: 'domcontentloaded', timeout: ROOM_TIMEOUT });

    const idle = idleScreen(page);
    const { roomLabel } = idle;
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

    return { ...idle, announceSong, send: announceSong.send };
}

function idleScreen(page: Page) {
    const roomCode = /^Room code: \d{4}$/;
    const qrWrapper = page
        .locator('div.absolute.inset-0.overscroll-y-contain')
        .filter({ has: page.getByText(roomCode) });
    return {
        roomLabel: qrWrapper.getByText(roomCode),
        qrCanvas: qrWrapper.locator('.bg-white canvas:visible'),
        qrWrapper,
        background: page.getByTestId('idle-background-player'),
    };
}

async function routeRoomSocket(page: Page, finishedMessages?: RawClientMessage[]) {
    type RoomUpdate = Extract<ServerMessage, { type: 'roomUpdate' }>;
    let announceSong: () => void = () => {
        throw new Error('Room WebSocket was not opened');
    };
    let sendToServer: (wire: string) => void = () => {
        throw new Error('Room WebSocket was not opened');
    };
    await page.routeWebSocket(`ws://127.0.0.1:${API_PORT}/ws`, (browser) => {
        const api = browser.connectToServer();
        sendToServer = (wire) => api.send(wire);
        browser.onMessage((wire) => {
            if (finishedMessages) {
                const message: RawClientMessage = JSON.parse(String(wire));
                if (message.type === 'videoFinished') finishedMessages.push(message);
            }
            api.send(wire);
        });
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
    return Object.assign(() => announceSong(), {
        send: (message: RawClientMessage) =>
            sendToServer(
                JSON.stringify({ ...message, id: crypto.randomUUID(), timestamp: Date.now() }),
            ),
    });
}

async function expectPlainIdleScreen({
    background,
    qrCanvas,
    qrWrapper,
}: ReturnType<typeof idleScreen>) {
    await expect(background).toHaveCount(0, { timeout: PLAYER_TIMEOUT });
    await expect(qrCanvas).toBeVisible({ timeout: PLAYER_TIMEOUT });
    await expect(qrWrapper).toHaveClass(/\bbg-background\b/, { timeout: PLAYER_TIMEOUT });
    await expect(qrWrapper).not.toHaveClass(OVER_VIDEO);
}

function readSavedMutePreference(page: Page) {
    return page.evaluate((key) => localStorage.getItem(key), IDLE_SOUND_KEY);
}

async function readSeeks(page: Page) {
    return page.evaluate(() => (window as unknown as { __e2eSeeks?: number[] }).__e2eSeeks ?? []);
}

/** Opens a collapsible settings section (collapsed by default) by its header. */
async function expandSection(page: Page | Locator, title: string) {
    const toggle = page.getByRole('button', { name: title, exact: true });
    await expect(toggle).toBeVisible({ timeout: PLAYER_TIMEOUT });
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

function idlePlayer(page: Page) {
    return page.getByTestId('idle-background-player').locator(FAKE_IFRAME);
}

async function expectIdleSound(page: Page, muted: boolean) {
    const toggle = page.getByRole('button', { name: muted ? 'Turn sound on' : 'Turn sound off' });
    await expect(toggle).toHaveAttribute('aria-pressed', String(!muted), {
        timeout: ROOM_TIMEOUT,
    });
    await expect(idlePlayer(page)).toHaveAttribute('data-muted', String(muted), {
        timeout: PLAYER_TIMEOUT,
    });
    return toggle;
}

for (const path of ROUTES) {
    test.describe(path === '/en' ? '/ host' : '/tv host', () => {
        test.use({
            viewport:
                path === '/en/tv' ? { width: 1920, height: 1080 } : { width: 1280, height: 720 },
            serviceWorkers: 'block',
        });

        test('shows the default API playlist behind the idle QR', async ({ page }) => {
            const { background, qrCanvas, qrWrapper } = await openIdleRoom(page, path);

            await expect(background).toBeAttached({ timeout: PLAYER_TIMEOUT });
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

        test('hides the idle QR after five minutes and consumes the first Enter', async ({
            page,
        }) => {
            await page.clock.install();
            const { background, qrWrapper } = await openIdleRoom(page, path);
            const player = idlePlayer(page);
            await expect(player).toHaveAttribute('data-playing', 'true', {
                timeout: PLAYER_TIMEOUT,
            });
            const qrSettings = qrWrapper.getByRole('button', { name: /opens room settings/i });
            if (path === '/en/tv') {
                await expect(
                    qrWrapper.locator('[data-focused="true"]').filter({
                        has: page.getByText(/^Room code: \d{4}$/),
                    }),
                ).toBeVisible();
            } else {
                await qrSettings.focus();
                await expect(qrSettings).toBeFocused();
            }
            const url = page.url();
            const settingsHeading = page.getByRole('heading', { name: 'Settings', exact: true });
            const expectHidden = async () => {
                await expect(qrWrapper).toHaveClass(/\bopacity-0\b/);
                await expect(qrWrapper).toHaveAttribute('aria-hidden', 'true');
                await expect(qrWrapper).toHaveAttribute('inert', '');
                await expect(background).toBeAttached();
                await expect(player).toHaveAttribute('data-playing', 'true');
            };
            const expectRevealed = async () => {
                await expect(qrWrapper).not.toHaveClass(/\bopacity-0\b/);
                await expect(qrWrapper).not.toHaveAttribute('aria-hidden', 'true');
                await expect(qrWrapper).not.toHaveAttribute('inert', '');
            };

            await page.clock.fastForward(IDLE_TIMEOUT);
            await expectHidden();
            await page.keyboard.press('Enter');
            await expectRevealed();
            await expect(page.getByRole('dialog')).toHaveCount(0);
            await expect(settingsHeading).toHaveCount(0);
            await expect(page).toHaveURL(url);

            await page.clock.fastForward(IDLE_TIMEOUT);
            await expectHidden();
            await page.mouse.move(50, 50);
            await expectRevealed();

            // Hide again, reveal with Enter only, then the next Enter must activate the QR control.
            await page.clock.fastForward(IDLE_TIMEOUT);
            await expectHidden();
            await page.keyboard.press('Enter');
            await expectRevealed();
            await expect(settingsHeading).toHaveCount(0);
            if (path === '/en') await expect(qrSettings).toBeFocused();
            await page.keyboard.press('Enter');
            await expect(settingsHeading).toBeVisible({ timeout: PLAYER_TIMEOUT });
        });

        test('toggles sound from muted to unmuted and back', async ({ page }) => {
            await openIdleRoom(page, path);
            const soundOn = await expectIdleSound(page, true);
            expect(await readSavedMutePreference(page)).toBeNull();
            if (path === '/en/tv') {
                // Reach the toggle with the D-pad only, then activate it with Enter.
                const focusedToggle = page
                    .locator('[data-focused="true"]')
                    .filter({ has: page.getByRole('button', { name: /Turn sound/ }) });
                for (const key of [
                    'ArrowDown',
                    'ArrowRight',
                    'ArrowDown',
                    'ArrowLeft',
                    'ArrowUp',
                ]) {
                    if (await focusedToggle.count()) break;
                    await page.keyboard.press(key);
                    await page.waitForTimeout(150);
                }
                await expect(focusedToggle).toHaveCount(1);
                await page.keyboard.press('Enter');
            } else {
                await soundOn.click();
            }
            const soundOff = await expectIdleSound(page, false);
            await expect(idlePlayer(page)).toHaveAttribute('data-unmute-calls', /^[1-9]\d*$/);
            expect(await readSavedMutePreference(page)).toBe('0');

            if (path === '/en') {
                await page.reload();
                await expectIdleSound(page, false);
                await expect(idlePlayer(page)).toHaveAttribute('data-initial-muted', 'true');
                await expect(idlePlayer(page)).toHaveAttribute(
                    'data-audio-calls',
                    /^mute(?:,mute)*,unMute(?:,|$)/,
                );
                expect(await readSavedMutePreference(page)).toBe('0');
            }

            await soundOff.click();
            await expectIdleSound(page, true);
            expect(await readSavedMutePreference(page)).toBe('1');
            if (path === '/en') {
                await page.reload();
                await expectIdleSound(page, true);
                await expect(idlePlayer(page)).toHaveAttribute(
                    'data-audio-calls',
                    /^mute(?:,mute)*$/,
                );
                await expect(idlePlayer(page)).toHaveAttribute('data-unmute-calls', '0');
                expect(await readSavedMutePreference(page)).toBe('1');
            }
        });

        test('keeps playing and retries unmute on input when unmute is blocked', async ({
            page,
        }) => {
            await page.addInitScript((key) => {
                if (window !== window.top) return;
                localStorage.setItem(key, '0');
                Object.assign(window, { __E2E_YT_BLOCK_UNMUTE__: true });
            }, IDLE_SOUND_KEY);
            const { qrWrapper } = await openIdleRoom(page, path);
            const player = idlePlayer(page);
            await expect(player).toHaveAttribute('data-playing', 'true', {
                timeout: PLAYER_TIMEOUT,
            });
            await expect(player).toHaveAttribute('data-unmute-calls', /^[1-9]\d*$/);
            await expect(player).toHaveAttribute('data-muted', 'true');
            await expect(qrWrapper).toHaveClass(OVER_VIDEO);
            expect(await readSavedMutePreference(page)).toBe('0');

            const callsBeforeInput = Number(await player.getAttribute('data-unmute-calls'));
            await page.mouse.move(50, 50);
            await expect(player).toHaveAttribute('data-unmute-calls', String(callsBeforeInput + 1));
            await expect(player).toHaveAttribute('data-playing', 'true');
            await expect(player).toHaveAttribute('data-muted', 'true');
            await expect(qrWrapper).toHaveClass(OVER_VIDEO);
            expect(await readSavedMutePreference(page)).toBe('0');
        });

        if (path === '/en/tv') {
            test('plays muted and can toggle sound when storage throws', async ({ page }) => {
                const pageErrors: Error[] = [];
                page.on('pageerror', (error) => pageErrors.push(error));
                await page.addInitScript(() => {
                    const unavailable = () => {
                        throw new DOMException('Storage is unavailable', 'SecurityError');
                    };
                    Storage.prototype.getItem = unavailable;
                    Storage.prototype.setItem = unavailable;
                });
                await openIdleRoom(page, path);
                const soundOn = await expectIdleSound(page, true);
                await expect(idlePlayer(page)).toHaveAttribute('data-playing', 'true');
                await soundOn.click();
                await expectIdleSound(page, false);
                expect(pageErrors).toEqual([]);
            });
        }

        test('plays the configured video IDs behind the idle QR', async ({ page }) => {
            await stubApiConfig(page, {
                type: 'videos',
                videoIds: ['UEQSkaqrMZA', 'BS99Q62sByE', 'QG5hZxfLscw'],
            });
            const { background } = await openIdleRoom(page, path);

            await expect(
                background.locator(
                    `${FAKE_IFRAME}[data-videoid="UEQSkaqrMZA"][data-playlist="BS99Q62sByE,QG5hZxfLscw"][data-list=""]`,
                ),
            ).toBeAttached({ timeout: PLAYER_TIMEOUT });
        });

        test('replaces the idle background with the song player when a song is added', async ({
            page,
        }) => {
            const { background, announceSong, qrWrapper } = await openIdleRoom(page, path);
            await expect(
                background.locator(`${FAKE_IFRAME}[data-list="${PLAYLIST_ID}"]`),
            ).toBeAttached({
                timeout: PLAYER_TIMEOUT,
            });
            await expect(qrWrapper).toHaveClass(OVER_VIDEO);

            announceSong();
            await expect(background).toHaveCount(0, { timeout: PLAYER_TIMEOUT });
            await expect(page.locator('.tv-idle-qr-zone--over-video')).toHaveCount(0);
            await expect(
                page.locator(
                    `${FAKE_IFRAME}[data-list=""][data-playlist=""][data-videoid]:not([data-videoid=""])`,
                ),
            ).toBeAttached({
                timeout: PLAYER_TIMEOUT,
            });
        });

        test('returns to the idle background and QR after the last song ends', async ({ page }) => {
            const videoId = '1234567890123456789';
            await page.route(`https://www.tiktok.com/player/v1/${videoId}?*`, (route) =>
                route.fulfill({ contentType: 'text/html', body: '<title>Test song</title>' }),
            );
            const finishedMessages: RawClientMessage[] = [];
            const { background, qrCanvas, qrWrapper, send } = await openIdleRoom(
                page,
                path,
                'ok',
                finishedMessages,
            );
            const playlist = background.locator(`${FAKE_IFRAME}[data-list="${PLAYLIST_ID}"]`);
            await expect(playlist).toBeAttached({ timeout: PLAYER_TIMEOUT });
            await expect(qrWrapper).toHaveClass(OVER_VIDEO);

            // A real server-side song (TikTok skips the YouTube embeddability lookup).
            send({
                type: 'addVideo',
                video: {
                    id: videoId,
                    source: 'tiktok',
                    title: 'Idle background test song',
                    url: `https://www.tiktok.com/@karaoke/video/${videoId}`,
                    type: 'video',
                    duration: 120,
                    duration_formatted: '2:00',
                    uploadedAt: '',
                    views: 0,
                    channels: [{ name: 'Protocol test', verified: false }],
                    thumbnails: [],
                },
            });
            const song = page.locator(`iframe[title="TikTok video ${videoId}"]`);
            await expect(song).toBeVisible({ timeout: PLAYER_TIMEOUT });
            await expect(background).toHaveCount(0, { timeout: PLAYER_TIMEOUT });

            await song
                .contentFrame()
                .locator('html')
                .evaluate(() => {
                    window.parent.postMessage(
                        { 'x-tiktok-player': true, type: 'onStateChange', value: 0 },
                        '*',
                    );
                });
            await expect(song).toHaveCount(0, { timeout: PLAYER_TIMEOUT });
            await expect(playlist).toBeAttached({ timeout: PLAYER_TIMEOUT });
            await expect(qrCanvas).toBeVisible({ timeout: PLAYER_TIMEOUT });
            await expect(qrWrapper).toHaveClass(OVER_VIDEO);
            expect(finishedMessages).toHaveLength(1);
        });

        for (const [title, status, idlePlaylist] of [
            ['no playlist is configured', 200, null],
            ['the config request fails', 500, { type: 'playlist', listId: PLAYLIST_ID }],
        ] as const) {
            test(`keeps the idle QR opaque when ${title}`, async ({ page }) => {
                await stubApiConfig(page, idlePlaylist, status);
                const [response, room] = await Promise.all([
                    page.waitForResponse(
                        (response) =>
                            isApiConfig(new URL(response.url())) &&
                            response.request().method() === 'GET',
                        { timeout: ROOM_TIMEOUT },
                    ),
                    openIdleRoom(page, path),
                ]);

                expect(response.status()).toBe(status);
                await expectPlainIdleScreen(room);
            });
        }

        test('skips one failing item and keeps playing the other, with no fallback', async ({
            page,
        }) => {
            // Start every shuffle from the same seed so the failing item #0 is tried.
            await page.addInitScript(() => {
                let seed = 7;
                Math.random = () => {
                    seed = (seed * 1103515245 + 12345) % 2147483648;
                    return seed / 2147483648;
                };
            });
            const room = await openIdleRoom(page, path, 'fail-first-item');
            const player = idlePlayer(page);

            await expect(page.locator('html')).toHaveAttribute('data-e2e-yt-errors', /[1-9]/, {
                timeout: PLAYER_TIMEOUT,
            });
            await expect(player).toHaveAttribute('data-playing', 'true', {
                timeout: PLAYER_TIMEOUT,
            });
            await expect
                .poll(() =>
                    player.getAttribute('data-plays').then((plays) => plays?.split(',').at(-1)),
                )
                .toBe('1');
            await page.waitForTimeout(500);
            await expect(room.background).toHaveCount(1);
            await expect(player).toHaveAttribute('data-playing', 'true');
            await expect(room.qrWrapper).toHaveClass(OVER_VIDEO);
        });

        test('restores the opaque idle QR after both playlist items fail', async ({ page }) => {
            const room = await openIdleRoom(page, path, 'fail');

            await expect(page.locator('html')).toHaveAttribute('data-e2e-yt-errors', '2', {
                timeout: PLAYER_TIMEOUT,
            });
            await expectPlainIdleScreen(room);
        });
    });
}

for (const path of ROUTES) {
    test.describe(path === '/en' ? '/ host shuffle' : '/tv host shuffle', () => {
        test('starts the idle video at 10 seconds once', async ({ page }) => {
            await openIdleRoom(page, path);
            const player = idlePlayer(page);
            await expect(player).toHaveAttribute('data-playing', 'true', {
                timeout: PLAYER_TIMEOUT,
            });
            await expect.poll(() => readSeeks(page)).toEqual([10]);
        });

        test('starts at 0 when the video is not longer than 10 seconds', async ({ page }) => {
            await page.addInitScript(() => {
                Object.assign(window, { __E2E_YT_DURATION__: 8 });
            });
            await openIdleRoom(page, path);
            const player = idlePlayer(page);
            await expect(player).toHaveAttribute('data-playing', 'true', {
                timeout: PLAYER_TIMEOUT,
            });
            await page.waitForTimeout(300);
            expect(await readSeeks(page)).toEqual([]);
        });

        test('moves to another video when the current one ends and seeks it to 10 seconds', async ({
            page,
        }) => {
            await openIdleRoom(page, path);
            const player = idlePlayer(page);
            await expect(player).toHaveAttribute('data-playing', 'true', {
                timeout: PLAYER_TIMEOUT,
            });
            await expect.poll(() => readSeeks(page)).toEqual([10]);
            await page.evaluate(() =>
                (window as unknown as { __e2eIdleEndVideo__: () => void }).__e2eIdleEndVideo__(),
            );
            await page.waitForTimeout(1000);
            await expect.poll(() => readSeeks(page)).toEqual([10, 10]);
        });
    });
}

test.describe('room idle settings', () => {
    test.use({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });

    const overrideId = 'PLe2eRoomOverride01';
    const settingsHeading = 'Idle background';
    const playlistLabel = 'YouTube playlist URL';

    async function openRoomCreator(page: Page) {
        await seedLayout(page, 'player');
        await installFakeYouTube(page, 'ok');
        await stubApiConfig(page, { type: 'playlist', listId: PLAYLIST_ID });
        await page.goto('/en', { waitUntil: 'domcontentloaded' });
        const { roomLabel, qrWrapper } = idleScreen(page);
        await expect(roomLabel).toBeVisible({ timeout: ROOM_TIMEOUT });
        const roomId = (await roomLabel.innerText()).slice(-4);
        await qrWrapper.getByRole('button', { name: /opens room settings/i }).click();
        await expandSection(page, settingsHeading);
        await expect(page.getByLabel(playlistLabel)).toBeVisible({ timeout: PLAYER_TIMEOUT });
        return roomId;
    }

    function newTvContext(browser: Browser) {
        return browser.newContext({
            baseURL: `http://127.0.0.1:${process.env.VKARA_E2E_WEB_PORT ?? '3100'}`,
            viewport: { width: 1920, height: 1080 },
            serviceWorkers: 'block',
        });
    }

    async function joinTv(page: Page, roomId: string) {
        await installFakeYouTube(page, 'ok');
        await stubApiConfig(page, { type: 'playlist', listId: PLAYLIST_ID });
        await page.goto(`/en/tv?roomId=${roomId}`, { waitUntil: 'domcontentloaded' });
        await expect(idleScreen(page).roomLabel).toHaveText(`Room code: ${roomId}`, {
            timeout: ROOM_TIMEOUT,
        });
        await expect(idlePlayer(page)).toHaveAttribute('data-list', PLAYLIST_ID, {
            timeout: PLAYER_TIMEOUT,
        });
    }

    async function joinRemoteAndOpenSettings(page: Page, host: Page, roomId: string) {
        await seedLayout(page, 'remote');
        await page.goto(new URL('/en', host.url()).href, { waitUntil: 'domcontentloaded' });
        await page.locator('#lobby-join-room-id').fill(roomId, { timeout: ROOM_TIMEOUT });
        await page.getByRole('button', { name: 'Join room', exact: true }).click();
        await page
            .getByRole('navigation', { name: 'Main navigation' })
            .getByRole('button', { name: 'More' })
            .click();
        await page.getByRole('menuitem', { name: 'Settings' }).click();
        const roomSettings = page.locator('section').filter({
            has: page.getByRole('heading', { name: 'Room', exact: true }),
        });
        await expect(roomSettings.getByText(roomId, { exact: true })).toBeVisible();
        return roomSettings;
    }

    test('applies host playlist, enabled state, and overlay timeout live on TV', async ({
        page: host,
        browser,
    }) => {
        const roomId = await openRoomCreator(host);
        const context = await newTvContext(browser);
        try {
            const tv = await context.newPage();
            await tv.clock.install();
            await joinTv(tv, roomId);
            const idle = idleScreen(tv);
            const player = idlePlayer(tv);

            await host
                .getByLabel(playlistLabel)
                .fill(`https://www.youtube.com/playlist?list=${overrideId}`);
            await host.getByRole('button', { name: 'Save playlist URL' }).click();
            await expect(player).toHaveAttribute('data-list', overrideId, {
                timeout: PLAYER_TIMEOUT,
            });

            await host.getByRole('button', { name: 'Use server default' }).click();
            await expect(player).toHaveAttribute('data-list', PLAYLIST_ID, {
                timeout: PLAYER_TIMEOUT,
            });

            const enabled = host.getByRole('switch', {
                name: 'Play a background when the room is idle',
            });
            await enabled.click();
            await expectIdleBackgroundOff(tv);
            await enabled.click();
            await expect(player).toHaveAttribute('data-list', PLAYLIST_ID, {
                timeout: PLAYER_TIMEOUT,
            });
            await expect(idle.qrCanvas).toBeVisible();

            await tv.clock.fastForward(IDLE_TIMEOUT);
            await expect(idle.qrWrapper).toHaveAttribute('aria-hidden', 'true');

            await host
                .getByRole('spinbutton', { name: 'Hide the idle overlay after (minutes)' })
                .fill('1');
            await host.getByRole('button', { name: 'Save auto-hide time' }).click();
            // A timeout change reveals an already hidden overlay and starts the new timer.
            await expect(idle.qrWrapper).not.toHaveAttribute('aria-hidden', 'true');
            await tv.clock.fastForward(61_000);
            await expect(idle.qrWrapper).toHaveAttribute('aria-hidden', 'true');
            await expect(player).toHaveAttribute('data-playing', 'true');
        } finally {
            await context.close();
        }
    });

    async function expectIdleBackgroundOff(tv: Page) {
        await expectPlainIdleScreen(idleScreen(tv));
        await expect(tv.getByRole('button', { name: 'Turn sound on' })).toHaveCount(0);
    }

    test('applies the room sound default unless the TV has a saved choice', async ({
        page: host,
        browser,
    }) => {
        const roomId = await openRoomCreator(host);
        const freshContext = await newTvContext(browser);
        try {
            const tv = await freshContext.newPage();
            await joinTv(tv, roomId);
            await expectIdleSound(tv, true);
            expect(await readSavedMutePreference(tv)).toBeNull();

            const muted = host.getByRole('switch', { name: 'Mute by default' });
            await expect(muted).toBeChecked();
            await muted.click();
            await expectIdleSound(tv, false);
            await expect(idlePlayer(tv)).toHaveAttribute('data-initial-muted', 'true');
            await expect(idlePlayer(tv)).toHaveAttribute(
                'data-audio-calls',
                /^mute(?:,mute)*,unMute(?:,|$)/,
            );
            expect(await readSavedMutePreference(tv)).toBeNull();

            const savedContext = await newTvContext(browser);
            try {
                const savedTv = await savedContext.newPage();
                await savedTv.addInitScript((key) => {
                    if (window === window.top) localStorage.setItem(key, '1');
                }, IDLE_SOUND_KEY);
                await joinTv(savedTv, roomId);
                await expectIdleSound(savedTv, true);
                await expect(idlePlayer(savedTv)).toHaveAttribute(
                    'data-audio-calls',
                    /^mute(?:,mute)*$/,
                );
                await expect(idlePlayer(savedTv)).toHaveAttribute('data-unmute-calls', '0');
                expect(await readSavedMutePreference(savedTv)).toBe('1');
            } finally {
                await savedContext.close();
            }
        } finally {
            await freshContext.close();
        }
    });

    test('shows idle settings to hosts but not to a room member', async ({
        page: creator,
        browser,
    }) => {
        const roomId = await openRoomCreator(creator);
        const hostContext = await browser.newContext({ serviceWorkers: 'block' });
        try {
            // The first remote in a TV-created room becomes a co-host and keeps that seat active.
            const hostPage = await hostContext.newPage();
            const host = await joinRemoteAndOpenSettings(hostPage, creator, roomId);
            // Idle background is its own collapsible section after the room and device sections.
            await expect(hostPage.getByText(settingsHeading, { exact: true })).toBeVisible();
            await expect(host.getByRole('switch', { name: 'Lock room' })).toBeVisible();
            await expandSection(hostPage, settingsHeading);
            await expect(hostPage.getByLabel(playlistLabel)).toBeVisible();

            const memberContext = await browser.newContext({ serviceWorkers: 'block' });
            try {
                const memberPage = await memberContext.newPage();
                const member = await joinRemoteAndOpenSettings(memberPage, creator, roomId);
                await expect(member.getByRole('button', { name: 'Leave Room' })).toBeVisible();
                await expect(member.getByRole('switch', { name: 'Lock room' })).toHaveCount(0);
                await expect(memberPage.getByText(settingsHeading, { exact: true })).toHaveCount(0);
                await expect(memberPage.getByLabel(playlistLabel)).toHaveCount(0);
                await expect(hostPage.getByLabel(playlistLabel)).toBeVisible();
            } finally {
                await memberContext.close();
            }
        } finally {
            await hostContext.close();
        }
    });
});

test.describe('settings sections', () => {
    test.use({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });

    test('/ keeps advanced sections collapsed by default and remembers them across reloads', async ({
        page,
    }) => {
        const { qrWrapper } = await openIdleRoom(page, '/en');
        await qrWrapper.getByRole('button', { name: /opens room settings/i }).click();
        const idle = page.getByRole('button', { name: 'Idle background', exact: true });
        const advanced = page.getByRole('button', { name: 'Advanced', exact: true });
        await expect(idle).toHaveAttribute('aria-expanded', 'false', { timeout: PLAYER_TIMEOUT });
        await expect(advanced).toHaveAttribute('aria-expanded', 'false');
        await expect(page.getByLabel('YouTube playlist URL')).toBeHidden();
        await expect(page.getByRole('button', { name: 'Copy agent instructions' })).toBeHidden();

        const headings = await page.locator('section:visible > div h2').allInnerTexts();
        expect(headings.map((heading) => heading.trim().toLowerCase())).toEqual([
            'room',
            'this device',
            'idle background',
            'advanced',
        ]);

        await advanced.click();
        await expect(advanced).toHaveAttribute('aria-expanded', 'true');
        await expect(page.getByRole('button', { name: 'Copy agent instructions' })).toBeVisible();
        expect(
            await page.evaluate(() => localStorage.getItem('vkara:settingsSection:advanced')),
        ).toBe('1');

        await page.reload({ waitUntil: 'domcontentloaded' });
        await idleScreen(page)
            .qrWrapper.getByRole('button', { name: /opens room settings/i })
            .click({ timeout: ROOM_TIMEOUT });
        await expect(page.getByRole('button', { name: 'Advanced', exact: true })).toHaveAttribute(
            'aria-expanded',
            'true',
            { timeout: PLAYER_TIMEOUT },
        );
        await expect(
            page.getByRole('button', { name: 'Idle background', exact: true }),
        ).toHaveAttribute('aria-expanded', 'false');
    });

    test('/tv opens and closes More settings with the D-pad without losing focus', async ({
        page,
    }) => {
        await openIdleRoom(page, '/en/tv');
        await page.keyboard.press('Enter');
        await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible({
            timeout: PLAYER_TIMEOUT,
        });
        const focused = page.locator('.tv-settings-scroll [data-focused="true"]');
        await expect(focused).toContainText('Show QR on TV');

        const more = page.locator('[data-tv-settings-section]');
        const expanded = more.locator('[aria-expanded]');
        for (
            let step = 0;
            step < 6 && !(await more.locator('[data-focused="true"]').count());
            step++
        ) {
            await page.keyboard.press('ArrowDown');
        }
        await expect(focused).toContainText('More settings');
        await expect(expanded).toHaveAttribute('aria-expanded', 'false');
        await expect(page.getByText('Language', { exact: true })).toHaveCount(0);

        await page.keyboard.press('Enter');
        await expect(expanded).toHaveAttribute('aria-expanded', 'true');
        await expect(focused).toContainText('More settings');
        await page.keyboard.press('ArrowDown');
        await expect(focused).toContainText('Language');
        await page.keyboard.press('ArrowUp');
        await expect(focused).toContainText('More settings');

        await page.keyboard.press('Enter');
        await expect(expanded).toHaveAttribute('aria-expanded', 'false');
        await expect(focused).toContainText('More settings');
        await page.keyboard.press('ArrowDown');
        await expect(focused).toContainText('Leave Room');
        await page.keyboard.press('ArrowUp');
        await expect(focused).toContainText('More settings');
    });
});
