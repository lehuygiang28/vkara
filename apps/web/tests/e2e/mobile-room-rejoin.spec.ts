import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import type { RoomResume } from '../../src/lib/room-resume';

type RoomDevice = { context: BrowserContext; page: Page };
type RoomScenario = {
    tv: RoomDevice;
    phone: RoomDevice & { resume: RoomResume };
    roomCode: string;
};

const ROOM_SOCKET_PATH = '/ws';
const TV_ROOM_BUTTON = 'Room QR code. Opens room settings.';
const LOBBY_TITLE = 'Join a room';

function resumeKey(roomCode: string): string {
    return `vkara-room-resume:${roomCode}`;
}

async function seedLayout(
    page: Page,
    layoutMode: 'player' | 'remote',
    { resetRoomSnapshot = false } = {},
): Promise<void> {
    await page.addInitScript(
        ({ layoutMode, resetRoomSnapshot }) => {
            if (window.top !== window) return;
            if (!resetRoomSnapshot && localStorage.getItem('youtube-storage')) return;
            localStorage.setItem(
                'youtube-storage',
                JSON.stringify({
                    state: { layoutMode, layoutModeSource: 'user', currentTab: 'search' },
                    version: 2,
                }),
            );
        },
        { layoutMode, resetRoomSnapshot },
    );
}

async function readResume(page: Page, roomCode: string): Promise<RoomResume | null> {
    const raw = await page.evaluate((key) => localStorage.getItem(key), resumeKey(roomCode));
    if (raw === null) return null;

    const entry: unknown = JSON.parse(raw);
    if (
        typeof entry !== 'object' ||
        entry === null ||
        !('participantId' in entry) ||
        typeof entry.participantId !== 'string' ||
        !entry.participantId ||
        !('token' in entry) ||
        typeof entry.token !== 'string' ||
        !entry.token ||
        !('owner' in entry) ||
        typeof entry.owner !== 'boolean'
    ) {
        throw new Error(`Invalid stored resume identity for room ${roomCode}`);
    }
    return { participantId: entry.participantId, token: entry.token, owner: entry.owner };
}

async function openPlayerRoom(page: Page): Promise<string> {
    await seedLayout(page, 'player');
    await page.goto('/en', { waitUntil: 'domcontentloaded' });
    const roomLabel = page
        .getByRole('button', { name: TV_ROOM_BUTTON })
        .getByText(/^Room code: \d{4}$/);
    await expect(roomLabel).toBeVisible({ timeout: 90_000 });
    return (await roomLabel.innerText()).slice(-4);
}

async function connectedLobby(page: Page, roomCode: string) {
    await expect(page.getByRole('heading', { name: LOBBY_TITLE })).toBeVisible({
        timeout: 60_000,
    });
    await page.locator('#lobby-join-room-id').fill(roomCode);
    const join = page.getByRole('button', { name: 'Join room' });
    await expect(join).toBeEnabled({ timeout: 60_000 });
    return join;
}

function mainNav(page: Page) {
    return page.getByRole('navigation', { name: 'Main navigation' });
}

async function openRemoteSettings(page: Page): Promise<void> {
    await mainNav(page).getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
}

async function expectDevices(tv: Page, total: number, online: number): Promise<void> {
    await expect(tv.getByText(`${total} devices · ${online} online`, { exact: true })).toBeVisible({
        timeout: 30_000,
    });
}

function observeAdmissions(page: Page): string[] {
    const admitted: string[] = [];
    page.on('websocket', (socket) => {
        if (new URL(socket.url()).pathname !== ROOM_SOCKET_PATH) return;
        socket.on('framereceived', ({ payload }) => {
            if (typeof payload !== 'string') return;
            const message: unknown = JSON.parse(payload);
            if (
                typeof message === 'object' &&
                message !== null &&
                'type' in message &&
                message.type === 'roomJoined' &&
                'yourParticipantId' in message &&
                typeof message.yourParticipantId === 'string'
            ) {
                admitted.push(message.yourParticipantId);
            }
        });
    });
    return admitted;
}

async function expectResumed(room: RoomScenario, page: Page, admitted: string[]): Promise<void> {
    await expect
        .poll(() => [...admitted], { timeout: 60_000 })
        .toContain(room.phone.resume.participantId);
    await expect(mainNav(page)).toBeVisible();
    await expect(page.getByRole('heading', { name: LOBBY_TITLE })).toBeHidden();
    expect(await readResume(page, room.roomCode)).toMatchObject({
        participantId: room.phone.resume.participantId,
        owner: false,
    });
    await expectDevices(room.tv.page, 2, 2);
}

async function leaveAndExpectLobby(page: Page, roomCode: string): Promise<void> {
    await openRemoteSettings(page);
    await page.getByRole('button', { name: 'Leave Room' }).click();
    await page.getByRole('button', { name: 'Confirm' }).click();

    await expect(page.getByRole('heading', { name: LOBBY_TITLE })).toBeVisible({
        timeout: 30_000,
    });
    const storedCredential = () =>
        page.evaluate((key) => localStorage.getItem(key), resumeKey(roomCode));
    await expect.poll(storedCredential).toBeNull();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await connectedLobby(page, roomCode);
    await expect(page.getByRole('heading', { name: LOBBY_TITLE })).toBeVisible();
    await expect(mainNav(page)).toBeHidden();
    expect(await storedCredential()).toBeNull();
}

const test = base.extend<{ tv: RoomDevice; room: RoomScenario }>({
    tv: async ({ browser, baseURL }, run) => {
        const context = await browser.newContext({ baseURL });
        try {
            await run({ context, page: await context.newPage() });
        } finally {
            await context.close();
        }
    },
    room: async ({ tv, context, page }, run) => {
        const roomCode = await openPlayerRoom(tv.page);
        await seedLayout(page, 'remote');
        await page.goto('/en', { waitUntil: 'domcontentloaded' });
        await (await connectedLobby(page, roomCode)).click();
        await expect(mainNav(page)).toBeVisible({ timeout: 60_000 });
        const resume = await readResume(page, roomCode);
        if (!resume || resume.owner) {
            throw new Error(`No guest resume identity for room ${roomCode}`);
        }

        await tv.page.getByRole('button', { name: TV_ROOM_BUTTON }).click();
        await expectDevices(tv.page, 2, 2);
        await run({ tv, phone: { context, page, resume }, roomCode });
    },
});

test.describe('remote guest room resume', () => {
    test('reload keeps the same guest participant', async ({ room }) => {
        const { page } = room.phone;
        const admitted = observeAdmissions(page);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await expectResumed(room, page, admitted);
    });

    test('tab discard auto-rejoins the guest on a new page', async ({ room }) => {
        await room.phone.page.close();
        await expectDevices(room.tv.page, 2, 1);

        const page = await room.phone.context.newPage();
        await seedLayout(page, 'remote', { resetRoomSnapshot: true });
        const admitted = observeAdmissions(page);
        await page.goto('/en', { waitUntil: 'domcontentloaded' });
        await expectResumed(room, page, admitted);
    });

    test('pagehide with persisted pageshow keeps the guest session usable', async ({ room }) => {
        const { page } = room.phone;
        await page.evaluate(() => {
            Object.defineProperty(document, 'visibilityState', {
                configurable: true,
                get: () => 'hidden',
            });
            document.dispatchEvent(new Event('visibilitychange'));
            window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
            Object.defineProperty(document, 'visibilityState', {
                configurable: true,
                get: () => 'visible',
            });
            window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
            document.dispatchEvent(new Event('visibilitychange'));
            Reflect.deleteProperty(document, 'visibilityState');
        });

        await openRemoteSettings(page);
        await page.getByText('2 devices · 2 online', { exact: true }).click();
        const name = page.getByLabel('Your name on this device', { exact: true });
        await name.fill('Resumed phone');
        await name.press('Enter');
        await room.tv.page.getByText('2 devices · 2 online', { exact: true }).click();
        await expect(room.tv.page.getByText('Resumed phone', { exact: true })).toBeVisible();
        expect((await readResume(page, room.roomCode))?.participantId).toBe(
            room.phone.resume.participantId,
        );
    });

    test('manual room-code re-entry without leaving resumes the guest', async ({ room }) => {
        await room.phone.page.close();
        await expectDevices(room.tv.page, 2, 1);

        const page = await room.phone.context.newPage();
        await seedLayout(page, 'remote', { resetRoomSnapshot: true });
        const key = resumeKey(room.roomCode);
        // Dropping an automatic WebSocket request would leave admission pending and block the form.
        await page.addInitScript((storageKey) => {
            if (window.top !== window) return;
            const saved = localStorage.getItem(storageKey);
            localStorage.removeItem(storageKey);
            if (saved === null) return;
            document.addEventListener('submit', () => localStorage.setItem(storageKey, saved), {
                capture: true,
                once: true,
            });
        }, key);

        const admitted = observeAdmissions(page);
        await page.goto('/en', { waitUntil: 'domcontentloaded' });
        const join = await connectedLobby(page, room.roomCode);
        expect(await readResume(page, room.roomCode)).toBeNull();
        expect(admitted).toEqual([]);
        await join.click();
        await expectResumed(room, page, admitted);
    });

    test('remote owner stays in the lobby after explicit leave and reload', async ({ page }) => {
        const roomCode = await openPlayerRoom(page);
        expect((await readResume(page, roomCode))?.owner).toBe(true);
        await page.getByRole('button', { name: /Search, queue, and playback controls/ }).click();
        await expect(mainNav(page)).toBeVisible();
        await leaveAndExpectLobby(page, roomCode);
    });

    test('remote guest stays in the lobby after explicit leave and reload', async ({ room }) => {
        await leaveAndExpectLobby(room.phone.page, room.roomCode);
        await expectDevices(room.tv.page, 1, 1);
    });
});
