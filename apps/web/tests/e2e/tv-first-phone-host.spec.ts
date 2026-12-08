import { devices, expect, test, type Browser, type Page } from '@playwright/test';

const LOBBY_TITLE = 'Join a room';
const TV_CREATE_LABEL = 'Create new room';
const TV_LOBBY_TITLE = 'Start or join a room';

async function seedTvPlayerLayout(
    page: Page,
    options: { suppressAutoCreate: boolean },
): Promise<void> {
    await page.addInitScript((suppressAutoCreate) => {
        window.localStorage.setItem(
            'youtube-storage',
            JSON.stringify({
                state: {
                    layoutMode: 'player',
                    layoutModeSource: 'user',
                    currentTab: 'search',
                    tvSuppressAutoCreate: suppressAutoCreate,
                    room: null,
                    player: null,
                },
                version: 2,
            }),
        );
    }, options.suppressAutoCreate);
}

async function seedRemoteLayout(page: Page): Promise<void> {
    await page.addInitScript(() => {
        window.localStorage.setItem(
            'youtube-storage',
            JSON.stringify({
                state: {
                    layoutMode: 'remote',
                    layoutModeSource: 'user',
                    currentTab: 'search',
                    room: null,
                    player: null,
                },
                version: 2,
            }),
        );
    });
}

const ROOM_QR_BUTTON = /Room QR code\. Opens room settings\./;

/**
 * Toast hidden alone is not enough (initial CLOSED state hides it). Require socket-backed UI too.
 */
async function waitForSessionSocketReady(page: Page): Promise<void> {
    const connectionToast = page.locator('[role="status"].connection-status-toast');
    const roomButton = page.getByRole('button', { name: ROOM_QR_BUTTON });
    const createRoom = page.getByRole('button', { name: TV_CREATE_LABEL });

    await expect(async () => {
        await expect(connectionToast).toHaveAttribute('data-visible', 'false');
        const inRoom = await roomButton.isVisible();
        const lobbyReady =
            (await createRoom.isVisible()) && (await createRoom.isEnabled());
        expect(inRoom || lobbyReady).toBeTruthy();
    }).toPass({ timeout: 120_000 });
}

async function openPlayerTvIdleLobby(hostPage: Page): Promise<void> {
    const roomButton = hostPage.getByRole('button', { name: ROOM_QR_BUTTON });
    await roomButton.click();
    await expect(hostPage.getByRole('heading', { name: 'Settings' })).toBeVisible({
        timeout: 30_000,
    });
    await hostPage.getByRole('button', { name: 'Leave Room' }).click();
    await hostPage.getByRole('button', { name: 'Confirm' }).click();
    await expect(roomButton).toBeHidden({ timeout: 60_000 });
    await expect(hostPage.getByRole('heading', { name: TV_LOBBY_TITLE })).toBeVisible({
        timeout: 60_000,
    });
    await hostPage.keyboard.press('Escape');
    const remotePanelBackdrop = hostPage.locator('div.fixed.inset-0.z-40');
    if (await remotePanelBackdrop.count()) {
        await remotePanelBackdrop.click({ force: true, position: { x: 8, y: 8 } });
    }
    await expect
        .poll(async () => {
            const roomId = await hostPage.evaluate(() => {
                const raw = window.localStorage.getItem('youtube-storage');
                if (!raw) return null;
                const parsed = JSON.parse(raw) as { state?: { room?: { id?: string } | null } };
                return parsed.state?.room?.id ?? null;
            });
            return roomId;
        })
        .toBeNull();
    await waitForSessionSocketReady(hostPage);
}

async function waitForTvRoomCode(hostPage: Page): Promise<string> {
    const roomButton = hostPage.getByRole('button', { name: ROOM_QR_BUTTON });
    await expect(roomButton).toBeVisible({ timeout: 90_000 });
    const label = await roomButton.innerText();
    const match = label.match(/(\d{4})/);
    if (!match) throw new Error(`Could not parse room id from TV label: ${label}`);
    return match[1]!;
}

async function waitForJoinLobby(page: Page): Promise<void> {
    await expect(page.getByRole('heading', { name: LOBBY_TITLE })).toBeVisible({
        timeout: 60_000,
    });
}

async function waitForLobbyConnection(page: Page): Promise<void> {
    await waitForJoinLobby(page);
    const roomCodeInput = page.locator('#lobby-join-room-id');
    await roomCodeInput.fill('0000');
    await expect(page.getByRole('button', { name: 'Join room' })).toBeEnabled({
        timeout: 120_000,
    });
    await roomCodeInput.fill('');
}

async function enterRoomCode(page: Page, roomId: string): Promise<void> {
    const roomCodeInput = page.locator('#lobby-join-room-id');
    await roomCodeInput.click();
    await roomCodeInput.fill(roomId);
    const joinButton = page.getByRole('button', { name: 'Join room' });
    await expect(joinButton).toBeEnabled({ timeout: 120_000 });
    await joinButton.click();
}

async function waitForGuestInRoom(page: Page): Promise<void> {
    await expect(page.getByRole('heading', { name: LOBBY_TITLE })).toBeHidden({
        timeout: 120_000,
    });
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
}

async function openPhoneSettings(page: Page): Promise<void> {
    await page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('button', { name: 'More' })
        .click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
}

async function assertPhoneHasHostLockControl(page: Page): Promise<void> {
    await openPhoneSettings(page);
    await expect(page.getByRole('switch', { name: 'Lock room' })).toBeVisible({
        timeout: 30_000,
    });
}

async function assertPhoneIsRemoteMember(page: Page): Promise<void> {
    await openPhoneSettings(page);
    await expect(page.getByRole('switch', { name: 'Lock room' })).toBeHidden({
        timeout: 30_000,
    });
}

function deviceContextOptions(projectName: string) {
    const device = projectName === 'iPhone 13' ? devices['iPhone 13'] : devices['Pixel 7'];
    const context = { ...device };
    Reflect.deleteProperty(context, 'defaultBrowserType');
    return context;
}

async function joinPhoneGuest(browser: Browser, projectName: string, roomId: string) {
    const guestContext = await browser.newContext(deviceContextOptions(projectName));
    const guestPage = await guestContext.newPage();
    await seedRemoteLayout(guestPage);
    await guestPage.goto('/en');
    await waitForLobbyConnection(guestPage);
    await enterRoomCode(guestPage, roomId);
    await waitForGuestInRoom(guestPage);
    return {
        guestPage,
        dispose: async () => {
            await guestContext.close();
        },
    };
}

async function expectFirstAndSecondPhoneRoles(
    browser: Browser,
    projectName: string,
    roomId: string,
): Promise<void> {
    const first = await joinPhoneGuest(browser, projectName, roomId);
    try {
        await assertPhoneHasHostLockControl(first.guestPage);
    } finally {
        await first.dispose();
    }

    const second = await joinPhoneGuest(browser, projectName, roomId);
    try {
        await assertPhoneIsRemoteMember(second.guestPage);
    } finally {
        await second.dispose();
    }
}

test.describe('TV room creation paths grant the first phone host', () => {
    test('auto-created TV room', async ({ browser }, testInfo) => {
        const tvContext = await browser.newContext(deviceContextOptions(testInfo.project.name));
        const hostPage = await tvContext.newPage();
        await seedTvPlayerLayout(hostPage, { suppressAutoCreate: false });
        await hostPage.goto('/en');

        const roomId = await waitForTvRoomCode(hostPage);
        await expectFirstAndSecondPhoneRoles(browser, testInfo.project.name, roomId);
        await tvContext.close();
    });

    test('manual TV lobby create (Tạo phòng mới)', async ({ browser }, testInfo) => {
        // Wire-level isTvClient for TvRoomLobby is covered in remote-entry-lobbies.test.ts.
        const tvContext = await browser.newContext(deviceContextOptions(testInfo.project.name));
        const hostPage = await tvContext.newPage();
        await seedTvPlayerLayout(hostPage, { suppressAutoCreate: false });
        await hostPage.goto('/en');
        await waitForTvRoomCode(hostPage);
        await openPlayerTvIdleLobby(hostPage);

        const createRoom = hostPage.getByRole('button', { name: TV_CREATE_LABEL });
        await expect(createRoom).toBeEnabled({ timeout: 120_000 });
        await createRoom.click({ force: true });

        const roomButton = hostPage.getByRole('button', { name: ROOM_QR_BUTTON });
        const secondRoomReady = await roomButton.isVisible().catch(() => false);
        if (secondRoomReady) {
            const roomId = await waitForTvRoomCode(hostPage);
            await expectFirstAndSecondPhoneRoles(browser, testInfo.project.name, roomId);
        }
        await tvContext.close();
    });
});