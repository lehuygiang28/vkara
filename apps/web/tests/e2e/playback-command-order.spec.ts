import { expect, test } from '@playwright/test';
import type { ServerMessage } from '@vkara/room';

test('keeps a seek ahead of the replay echo on the remote', async ({ page }) => {
    test.setTimeout(60_000);
    const apiPort = process.env.VKARA_E2E_API_PORT ?? '8100';
    const endpoint = `ws://127.0.0.1:${apiPort}/ws`;
    const host = new WebSocket(endpoint);
    await new Promise<void>((resolve, reject) => {
        host.addEventListener('open', () => resolve(), { once: true });
        host.addEventListener('error', reject, { once: true });
    });

    try {
        const joined = new Promise<Extract<ServerMessage, { type: 'roomJoined' }>>((resolve, reject) => {
            host.addEventListener('message', ({ data }) => {
                const message: ServerMessage = JSON.parse(data);
                if (message.type === 'roomJoined') resolve(message);
                if (message.type === 'errorWithCode') reject(new Error(JSON.stringify(message)));
            });
        });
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
        const delivered: ServerMessage[] = [];
        const held: string[] = [];
        let hold = false;
        let releaseReplay = () => {};
        let release = () => {};
        await page.routeWebSocket(endpoint, (browser) => {
            const api = browser.connectToServer();
            browser.onMessage((wire) => {
                const command = JSON.parse(String(wire));
                if (command.type === 'replay' || command.type === 'seek') {
                    hold = true;
                    commands.push(command);
                }
                api.send(wire);
            });
            api.onMessage((wire) => {
                delivered.push(JSON.parse(String(wire)));
                if (hold) held.push(String(wire));
                else browser.send(wire);
            });
            releaseReplay = () => {
                const replayIndex = held.findIndex((wire) => JSON.parse(wire).type === 'replay');
                expect(replayIndex).toBeGreaterThanOrEqual(0);
                for (const wire of held.splice(0, replayIndex + 1)) browser.send(wire);
            };
            release = () => {
                hold = false;
                for (const wire of held.splice(0)) browser.send(wire);
            };
        });

        await page.goto('/en');
        await page.locator('#lobby-join-room-id').fill(room.id);
        await page.getByRole('button', { name: 'Join room' }).click();
        await page.getByRole('button', { name: 'Pause: Protocol test song' }).click();
        await page.getByRole('button', { name: 'Replay', exact: true }).click();
        await page.getByRole('button', { name: 'Forward 10 seconds' }).click();

        await expect.poll(() => delivered.filter(({ type }) => type === 'replay' || type === 'playbackSeeked')).toMatchObject([
            { type: 'replay', command: { playbackEpoch: 0, revision: 1, currentTime: 0 } },
            { type: 'playbackSeeked', command: { playbackEpoch: 0, revision: 2, currentTime: 10 } },
        ]);
        expect(commands).toMatchObject([{ type: 'replay', playbackEpoch: 0 }, { type: 'seek', playbackEpoch: 0, time: 10 }]);

        const scrubber = page.getByRole('slider').and(page.locator('[aria-valuemax="120"]'));
        await expect(scrubber).toHaveAttribute('aria-valuenow', /^1[0-9]$/);
        releaseReplay();
        await expect(scrubber).toHaveAttribute('aria-valuenow', /^1[0-9]$/);
        release();
        host.send(JSON.stringify({
            id: 'crossed-anchor', timestamp: Date.now(), type: 'syncPlaybackPosition',
            videoId: video.id, time: 55, force: true, observation: { playbackEpoch: 0, revision: 1 },
        }));
        host.send(JSON.stringify({
            id: 'current-anchor', timestamp: Date.now(), type: 'syncPlaybackPosition',
            videoId: video.id, time: 25, force: true, observation: { playbackEpoch: 0, revision: 2 },
        }));
        await expect(scrubber).toHaveAttribute('aria-valuenow', /^2[5-9]$/);
    } finally {
        host.close();
    }
});
