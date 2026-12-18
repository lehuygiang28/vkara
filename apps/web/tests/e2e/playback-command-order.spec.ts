import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { PlaybackCommand, ServerMessage } from '@vkara/room';

type TimelineEvent =
    | ({ event: 'echo-held' | 'echo-released' } & Pick<
          PlaybackCommand,
          'kind' | 'playbackEpoch' | 'revision' | 'currentTime'
      >)
    | {
          event: 'scrubber-before-replay' | 'scrubber-after-replay' | 'current-anchor';
          seconds: number;
      }
    | { event: 'scrubber-during-replay'; seconds: number[] }
    | { event: 'volume-marker-rendered'; volume: number };

test('keeps a seek ahead of the replay echo on the remote', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const apiPort = process.env.VKARA_E2E_API_PORT ?? '8100';
    const endpoint = `ws://127.0.0.1:${apiPort}/ws`;
    const evidence = Boolean(process.env.VKARA_E2E_EVIDENCE);
    const timeline: TimelineEvent[] = [];
    const recordEcho = (event: 'echo-held' | 'echo-released', message: ServerMessage) => {
        if ((message.type === 'replay' || message.type === 'playbackSeeked') && message.command) {
            const { kind, playbackEpoch, revision, currentTime } = message.command;
            timeline.push({ event, kind, playbackEpoch, revision, currentTime });
        }
    };
    if (evidence) {
        await page.route('**/*', (route) => {
            const host = new URL(route.request().url()).hostname;
            return host === '127.0.0.1' ? route.continue() : route.abort();
        });
    }
    const host = new WebSocket(endpoint);
    try {
        await new Promise<void>((resolve, reject) => {
            host.addEventListener('open', () => resolve(), { once: true });
            host.addEventListener('error', reject, { once: true });
        });
        const joined = new Promise<Extract<ServerMessage, { type: 'roomJoined' }>>(
            (resolve, reject) => {
                host.addEventListener('message', ({ data }) => {
                    const message: ServerMessage = JSON.parse(data);
                    if (message.type === 'roomJoined') resolve(message);
                    if (message.type === 'errorWithCode') reject(new Error(message.code));
                });
            },
        );
        const video = {
            id: 'karaoke0001', title: 'Protocol test song', url: 'https://www.youtube.com/watch?v=karaoke0001',
            type: 'video', duration: 120, duration_formatted: '2:00', uploadedAt: '', views: 0,
            channels: [{ name: 'Protocol test', verified: false }], thumbnails: [],
        };
        host.send(JSON.stringify({
            id: 'create', timestamp: Date.now(), type: 'createRoom', isTvClient: true,
            restore: {
                playingNow: video, videoQueue: [], isPlaying: false, currentTime: 30, volume: 100,
                showQRInPlayer: false, captionsEnabled: false, captionsLanguage: 'en', captionTracks: [],
                captionTracksVideoId: null, tiktokPhotoIndex: 0, tiktokPhotoMaxIndex: 0,
            },
        }));
        const { room } = await joined;

        const commands: Array<{ type: string; playbackEpoch: number; time?: number }> = [];
        type Echo = Extract<ServerMessage, { type: 'replay' | 'playbackSeeked' }>;
        const held: Array<{ wire: string; message: Echo }> = [];
        let releaseEcho: (type: Echo['type']) => void = () => {
            throw new Error('The remote has not connected');
        };
        await page.routeWebSocket(endpoint, (browser) => {
            const api = browser.connectToServer();
            browser.onMessage((wire) => {
                const command = JSON.parse(String(wire));
                if (command.type === 'replay' || command.type === 'seek') {
                    commands.push(command);
                }
                api.send(wire);
            });
            api.onMessage((wire) => {
                const message: ServerMessage = JSON.parse(String(wire));
                if (message.type === 'replay' || message.type === 'playbackSeeked') {
                    held.push({ wire: String(wire), message });
                    recordEcho('echo-held', message);
                } else browser.send(wire);
            });
            releaseEcho = (type) => {
                const echo = held.shift();
                if (!echo || echo.message.type !== type) throw new Error(`Missing ${type} echo`);
                browser.send(echo.wire);
                recordEcho('echo-released', echo.message);
            };
        });

        await page.goto('/en');
        await page.locator('#lobby-join-room-id').fill(room.id);
        await page.getByRole('button', { name: 'Join room' }).click();
        await page.getByRole('button', { name: 'Pause: Protocol test song' }).click();
        await page.getByRole('button', { name: 'Replay', exact: true }).click();
        await page.getByRole('button', { name: 'Forward 10 seconds' }).click();

        await expect
            .poll(() => held.map(({ message }) => message))
            .toMatchObject([
                { type: 'replay', command: { playbackEpoch: 0, revision: 1, currentTime: 0 } },
                {
                    type: 'playbackSeeked',
                    command: { playbackEpoch: 0, revision: 2, currentTime: 10 },
                },
            ]);
        expect(commands).toMatchObject([
            { type: 'replay', playbackEpoch: 0 },
            { type: 'seek', playbackEpoch: 0, time: 10 },
        ]);

        const scrubber = page.getByRole('slider').and(page.locator('[aria-valuemax="120"]'));
        await expect(scrubber).toHaveAttribute('aria-valuenow', /^1[0-9]$/);
        timeline.push({
            event: 'scrubber-before-replay',
            seconds: Number(await scrubber.getAttribute('aria-valuenow')),
        });
        const observation = await page.evaluateHandle(() => {
            const seconds: number[] = [];
            const selector = '[role="slider"][aria-valuemax="120"]';
            const observer = new MutationObserver((records) => {
                for (const record of records) {
                    if (
                        record.target instanceof Element &&
                        record.target.matches(selector) &&
                        record.oldValue !== null
                    ) {
                        seconds.push(Number(record.oldValue));
                    }
                    for (const node of record.removedNodes) {
                        if (!(node instanceof Element)) continue;
                        const slider = node.matches(selector) ? node : node.querySelector(selector);
                        const value = slider?.getAttribute('aria-valuenow');
                        if (value != null) seconds.push(Number(value));
                    }
                }
                const value = document.querySelector(selector)?.getAttribute('aria-valuenow');
                if (value != null) seconds.push(Number(value));
            });
            observer.observe(document.body, {
                subtree: true,
                childList: true,
                attributes: true,
                attributeOldValue: true,
                attributeFilter: ['aria-valuenow'],
            });
            return { observer, seconds };
        });
        releaseEcho('replay');
        host.send(
            JSON.stringify({
                id: 'volume-marker',
                timestamp: Date.now(),
                type: 'setVolume',
                volume: 73,
            }),
        );
        // A later frame's visible effect proves the browser processed the delayed replay. The seek echo is still held.
        const volume = page.getByRole('slider').and(page.locator('[aria-valuemax="100"]'));
        await expect(volume).toHaveAttribute('aria-valuenow', '73');
        timeline.push({ event: 'volume-marker-rendered', volume: 73 });
        const seconds = await observation.evaluate(({ observer, seconds }) => {
            observer.disconnect();
            return [...new Set(seconds)];
        });
        await observation.dispose();
        timeline.push({ event: 'scrubber-during-replay', seconds });
        timeline.push({
            event: 'scrubber-after-replay',
            seconds: Number(await scrubber.getAttribute('aria-valuenow')),
        });
        await expect(scrubber).toHaveAttribute('aria-valuenow', /^1[0-9]$/);
        expect(seconds.length).toBeGreaterThan(0);
        expect(
            seconds.every((value) => value >= 10 && value < 20),
            'scrubber must not reset during delayed replay',
        ).toBe(true);
        if (evidence)
            await page.screenshot({ path: testInfo.outputPath('scrubber-after-replay.png') });
        releaseEcho('playbackSeeked');
        host.send(JSON.stringify({
            id: 'crossed-anchor', timestamp: Date.now(), type: 'syncPlaybackPosition',
            videoId: video.id, time: 55, force: true, observation: { playbackEpoch: 0, revision: 1 },
        }));
        host.send(JSON.stringify({
            id: 'current-anchor', timestamp: Date.now(), type: 'syncPlaybackPosition',
            videoId: video.id, time: 25, force: true, observation: { playbackEpoch: 0, revision: 2 },
        }));
        await expect(scrubber).toHaveAttribute('aria-valuenow', /^2[5-9]$/);
        timeline.push({
            event: 'current-anchor',
            seconds: Number(await scrubber.getAttribute('aria-valuenow')),
        });
    } finally {
        host.close();
        if (evidence)
            await writeFile(
                testInfo.outputPath('timeline.json'),
                JSON.stringify(timeline, null, 2) + '\n',
            );
    }
});
