import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
const API_PORT = Number(process.env.VKARA_E2E_API_PORT ?? 8100);
const API_WS = `ws://127.0.0.1:${API_PORT}/ws`;

type ResumeProof = {
    roomId: string;
    participantId: string;
    token: string;
    owner: boolean;
};

type RoomJoined = {
    type: 'roomJoined';
    room: { id: string; hostDeviceId: string; participants: Record<string, { role: string }> };
    yourParticipantId?: string;
    resumeToken?: string;
    requestId?: string;
};

async function wsRequest<T extends { type: string }>(
    body: Record<string, unknown>,
    expectedType: T['type'],
): Promise<T> {
    const ws = new WebSocket(API_WS);
    const messages: Array<Record<string, unknown>> = [];
    ws.addEventListener('message', (event) => {
        messages.push(JSON.parse(String(event.data)) as Record<string, unknown>);
    });
    await new Promise<void>((resolve, reject) => {
        ws.addEventListener('open', () => resolve(), { once: true });
        ws.addEventListener('error', reject, { once: true });
    });
    const frame = {
        ...body,
        id: randomUUID(),
        timestamp: Date.now(),
        requiresAck: true,
    };
    ws.send(JSON.stringify(frame));
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
        const hit = messages.find((message) => message.type === expectedType);
        if (hit) {
            ws.close();
            return hit as T;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    ws.close();
    throw new Error(`Timed out waiting for ${expectedType}; got ${messages.map((m) => m.type).join(',')}`);
}

async function createRemoteHostSession(): Promise<ResumeProof> {
    const joined = await wsRequest<RoomJoined>(
        { type: 'createRoom', isTvClient: false, displayName: 'E2E Host' },
        'roomJoined',
    );
    const roomId = joined.room.id;
    const participantId = joined.yourParticipantId ?? joined.room.hostDeviceId;
    const token = joined.resumeToken;
    if (!token) {
        throw new Error('Expected resume token on roomJoined');
    }
    return { roomId, participantId, token, owner: joined.room.hostDeviceId === participantId };
}

async function installResume(page: Page, proof: ResumeProof): Promise<void> {
    await page.evaluate(
        ({
            proof: entry,
            prefix,
        }: {
            proof: ResumeProof;
            prefix: string;
        }) => {
            window.localStorage.setItem(
                `${prefix}${entry.roomId}`,
                JSON.stringify({
                    participantId: entry.participantId,
                    token: entry.token,
                    owner: entry.owner,
                }),
            );
        },
        { proof, prefix: 'vkara-room-resume:' },
    );
}

async function readResumeFromPage(page: Page, roomId: string): Promise<ResumeProof | null> {
    return page.evaluate((id: string) => {
        const raw = window.localStorage.getItem(`vkara-room-resume:${id}`);
        if (!raw) return null;
        try {
            const entry = JSON.parse(raw) as Omit<ResumeProof, 'roomId'>;
            if (entry.participantId && entry.token) {
                return { ...entry, roomId: id };
            }
        } catch {
            return null;
        }
        return null;
    }, roomId);
}

async function waitForSession(page: Page): Promise<void> {
    await page.waitForFunction(() => {
        const bridge = (
            window as unknown as {
                __vkaraE2e?: { ws: { connectionStatus: string; roomSessionEpoch: number; connectionEpoch: number }; yt: { room: { id: string } | null; participantId: string | null } };
            }
        ).__vkaraE2e;
        if (!bridge) return false;
        const { ws, yt } = bridge;
        if (ws.connectionStatus !== 'OPEN') return false;
        if (!yt.room?.id) return false;
        return ws.roomSessionEpoch === ws.connectionEpoch;
    });
}

async function joinLobbyVisible(page: Page): Promise<boolean> {
    return page.getByText('Enter the 4-digit code from the TV or scan the QR code.').isVisible();
}

async function joinWithRoomCode(page: Page, roomId: string): Promise<void> {
    await page.getByLabel('Room code').click();
    await page.keyboard.type(roomId);
    await page.getByRole('button', { name: 'Join Room' }).click();
}

async function sessionSnapshot(page: Page): Promise<{
    participantId: string | null;
    isHost: boolean;
    lobby: boolean;
}> {
    return page.evaluate(() => {
        const bridge = (
            window as unknown as {
                __vkaraE2e?: {
                    yt: {
                        room: { id: string; hostDeviceId: string; participants: Record<string, { role: string }> } | null;
                        participantId: string | null;
                    };
                };
            }
        ).__vkaraE2e;
        const room = bridge?.yt.room;
        const participantId = bridge?.yt.participantId ?? room?.hostDeviceId ?? null;
        const role = participantId ? room?.participants?.[participantId]?.role : undefined;
        const lobby = !room?.id;
        return {
            participantId,
            isHost: role === 'host' || room?.hostDeviceId === participantId,
            lobby,
        };
    });
}

async function primeInRoom(page: Page, proof: ResumeProof): Promise<void> {
    await page.goto('/en');
    await installResume(page, proof);
    await page.reload();
    await waitForSession(page);
}

test.describe('mobile room resume', () => {
    let proof: ResumeProof;

    test.beforeAll(async () => {
        proof = await createRemoteHostSession();
    });

    test('reload restores the same host participant', async ({ page }) => {
        await primeInRoom(page, proof);
        const before = await sessionSnapshot(page);
        expect(before.participantId).toBe(proof.participantId);
        expect(before.isHost).toBe(true);
        expect(await joinLobbyVisible(page)).toBe(false);

        await page.reload();
        await waitForSession(page);
        const after = await sessionSnapshot(page);
        expect(after.participantId).toBe(proof.participantId);
        expect(after.isHost).toBe(true);
        expect(await joinLobbyVisible(page)).toBe(false);
    });

    test('tab discard keeps the resume token and auto-rejoins', async ({ context }) => {
        const first = await context.newPage();
        await primeInRoom(first, proof);
        const stored = await readResumeFromPage(first, proof.roomId);
        expect(stored?.participantId).toBe(proof.participantId);
        await first.close();

        const second = await context.newPage();
        await installResume(second, proof);
        await second.goto('/en');
        await waitForSession(second);
        const after = await sessionSnapshot(second);
        expect(after.participantId).toBe(proof.participantId);
        expect(after.isHost).toBe(true);
        expect(await joinLobbyVisible(second)).toBe(false);
        await second.close();
    });

    test('pagehide and persisted pageshow keeps the same host', async ({ page }) => {
        await primeInRoom(page, proof);
        await page.evaluate(() => {
            window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
        });
        await page.evaluate(() => {
            window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        });
        await waitForSession(page);
        const after = await sessionSnapshot(page);
        expect(after.participantId).toBe(proof.participantId);
        expect(after.isHost).toBe(true);
        expect(await joinLobbyVisible(page)).toBe(false);
    });

    test('manual room-code entry resumes instead of minting a new participant', async ({
        page,
    }) => {
        await page.goto('/en');
        await installResume(page, proof);
        await page.reload();
        await page.waitForTimeout(500);
        const lobbyBefore = await joinLobbyVisible(page);
        if (!lobbyBefore) {
            await page.evaluate(() => {
                (
                    window as unknown as { __vkaraE2e?: { yt: { setRoom: (room: null) => void } } }
                ).__vkaraE2e?.yt.setRoom(null);
            });
        }
        expect(await joinLobbyVisible(page)).toBe(true);
        await joinWithRoomCode(page, proof.roomId);
        await waitForSession(page);
        const after = await sessionSnapshot(page);
        expect(after.participantId).toBe(proof.participantId);
        expect(after.isHost).toBe(true);
        expect(await joinLobbyVisible(page)).toBe(false);
    });

    test('survives a websocket drop longer than the heartbeat grace period', async ({ page }) => {
        test.setTimeout(180_000);
        await primeInRoom(page, proof);
        await page.evaluate(() => {
            (
                window as unknown as { __vkaraE2e?: { ws: { disconnect: () => void } } }
            ).__vkaraE2e?.ws.disconnect();
        });
        await page.waitForTimeout(20_000);
        await page.evaluate(() => {
            (
                window as unknown as {
                    __vkaraE2e?: { ws: { connect: () => void; forceReconnect: () => void } };
                }
            ).__vkaraE2e?.ws.forceReconnect();
        });
        await waitForSession(page);
        const after = await sessionSnapshot(page);
        expect(after.participantId).toBe(proof.participantId);
        expect(after.isHost).toBe(true);
        expect(await joinLobbyVisible(page)).toBe(false);
    });
});