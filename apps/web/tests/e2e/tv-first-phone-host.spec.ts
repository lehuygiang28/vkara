import { devices, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

const LOBBY_TITLE = 'Join a room';
const TV_CREATE_LABEL = 'Create new room';
const TV_LOBBY_TITLE = 'Start or join a room';
const ROOM_QR_BUTTON = /Room QR code\. Opens room settings\./;
const ROOM_CODE_TIMEOUT_MS = 120_000;
const SOCKET_READY_TIMEOUT_MS = 60_000;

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

async function safeClosePageAndContext(page: Page | undefined, context: BrowserContext): Promise<void> {
    if (page) {
        try {
            if (!page.isClosed()) {
                await page.close({ runBeforeUnload: false });
            }
        } catch {
            // Context teardown may already be in progress.
        }
    }
    try {
        await context.close();
    } catch {
        // Browser may already be closing.
    }
}

/**
 * TvRoomLobby in the player idle overlay (not the settings drawer "Create Room").
 */
function tvRoomLobbyCreateButton(page: Page) {
    return page
        .getByRole('heading', { name: TV_LOBBY_TITLE, level: 2 })
        .locator('xpath=ancestor::div[contains(@class,"pointer-events-auto")]')
        .getByRole('button', { name: TV_CREATE_LABEL, exact: true });
}

async function waitForSessionSocketReady(page: Page): Promise<void> {
    const connectionToast = page.locator('[role="status"].connection-status-toast');
    const roomButton = page.getByRole('button', { name: ROOM_QR_BUTTON });
    const lobbyCreate = tvRoomLobbyCreateButton(page);

    await expect(async () => {
        await expect(connectionToast).toHaveAttribute('data-visible', 'false');
        const inRoom = await roomButton.isVisible();
        const lobbyVisible = await page.getByRole('heading', { name: TV_LOBBY_TITLE }).isVisible();
        const lobbyReady =
            lobbyVisible && (await lobbyCreate.isVisible()) && (await lobbyCreate.isEnabled());
        expect(inRoom || lobbyReady).toBeTruthy();
    }).toPass({ timeout: SOCKET_READY_TIMEOUT_MS });
}

async function closeRemoteSettingsPanel(hostPage: Page): Promise<void> {
    const settingsHeading = hostPage.getByRole('heading', { name: 'Settings', level: 1 });
    if (!(await settingsHeading.isVisible().catch(() => false))) {
        return;
    }
    await hostPage.keyboard.press('Escape');
    const backdrop = hostPage.locator('div.fixed.inset-0.z-40.bg-black\\/60');
    await expect(backdrop).toBeVisible({ timeout: 15_000 });
    // Tap the dimmed region left of the drawer (drawer is `max-w-md` on the right).
    await backdrop.click({ position: { x: 48, y: 360 } });
    if (await settingsHeading.isVisible().catch(() => false)) {
        await hostPage.keyboard.press('Escape');
    }
    await expect(settingsHeading).toBeHidden({ timeout: 30_000 });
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
    // Persisted storage resets tvSuppressAutoCreate on migrate; lobby visibility is the source of truth.
    await expect(hostPage.getByRole('heading', { name: TV_LOBBY_TITLE })).toBeVisible();
    await closeRemoteSettingsPanel(hostPage);
    await waitForSessionSocketReady(hostPage);
}

async function parseRoomIdFromHostPage(hostPage: Page): Promise<string> {
    const roomButton = hostPage.getByRole('button', { name: ROOM_QR_BUTTON });
    const label = await roomButton.innerText();
    const match = label.match(/(\d{4})/);
    if (!match) throw new Error(`Could not parse room id from TV label: ${label}`);
    return match[1]!;
}

async function waitForTvRoomCode(hostPage: Page): Promise<string> {
    const roomButton = hostPage.getByRole('button', { name: ROOM_QR_BUTTON });
    await expect(roomButton).toBeVisible({ timeout: ROOM_CODE_TIMEOUT_MS });
    return parseRoomIdFromHostPage(hostPage);
}

async function waitForTvRoomCodeOtherThan(hostPage: Page, notRoomId: string): Promise<string> {
    let roomId = '';
    await expect(async () => {
        roomId = await waitForTvRoomCode(hostPage);
        expect(roomId).not.toEqual(notRoomId);
    }).toPass({ timeout: ROOM_CODE_TIMEOUT_MS });
    return roomId;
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
        timeout: 60_000,
    });
    await roomCodeInput.fill('');
}

async function enterRoomCode(page: Page, roomId: string): Promise<void> {
    const roomCodeInput = page.locator('#lobby-join-room-id');
    await roomCodeInput.click();
    await roomCodeInput.fill(roomId);
    const joinButton = page.getByRole('button', { name: 'Join room' });
    await expect(joinButton).toBeEnabled({ timeout: 60_000 });
    await joinButton.click();
}

async function waitForGuestInRoom(page: Page): Promise<void> {
    await expect(page.getByRole('heading', { name: LOBBY_TITLE })).toBeHidden({
        timeout: 60_000,
    });
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
}

async function openPhoneSettings(page: Page): Promise<void> {
    await page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('button', { name: 'More' })
        .click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible({
        timeout: 30_000,
    });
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

function phoneContextOptions(projectName: string) {
    const device = projectName === 'iPhone 13' ? devices['iPhone 13'] : devices['Pixel 7'];
    const context = { ...device };
    Reflect.deleteProperty(context, 'defaultBrowserType');
    return context;
}

/** Wide viewport so the settings drawer does not cover the full screen (backdrop stays tappable). */
function tvHostContextOptions(projectName: string) {
    return {
        ...phoneContextOptions(projectName),
        viewport: { width: 1280, height: 720 },
    };
}

async function joinPhoneGuest(browser: Browser, projectName: string, roomId: string) {
    const guestContext = await browser.newContext(phoneContextOptions(projectName));
    const guestPage = await guestContext.newPage();
    await seedRemoteLayout(guestPage);
    await guestPage.goto('/en');
    await waitForLobbyConnection(guestPage);
    await enterRoomCode(guestPage, roomId);
    await waitForGuestInRoom(guestPage);
    return {
        guestPage,
        guestContext,
        dispose: async () => safeClosePageAndContext(guestPage, guestContext),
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
        const tvContext = await browser.newContext(tvHostContextOptions(testInfo.project.name));
        const hostPage = await tvContext.newPage();
        try {
            await seedTvPlayerLayout(hostPage, { suppressAutoCreate: false });
            await hostPage.goto('/en');
            const roomId = await waitForTvRoomCode(hostPage);
            await expectFirstAndSecondPhoneRoles(browser, testInfo.project.name, roomId);
        } finally {
            await safeClosePageAndContext(hostPage, tvContext);
        }
    });

    test('manual TV lobby create (Tạo phòng mới)', async ({ browser }, testInfo) => {
        const tvContext = await browser.newContext(tvHostContextOptions(testInfo.project.name));
        const hostPage = await tvContext.newPage();
        try {
            await seedTvPlayerLayout(hostPage, { suppressAutoCreate: false });
            await hostPage.goto('/en');
            const firstRoomId = await waitForTvRoomCode(hostPage);
            await openPlayerTvIdleLobby(hostPage);

            await expect(hostPage.getByRole('heading', { name: 'Settings', level: 1 })).toBeHidden({
                timeout: 30_000,
            });
            const lobbyCreate = tvRoomLobbyCreateButton(hostPage);
            await expect(lobbyCreate).toBeVisible({ timeout: 30_000 });
            await expect(lobbyCreate).toBeEnabled({ timeout: SOCKET_READY_TIMEOUT_MS });
            await lobbyCreate.click({ timeout: 30_000 });

            await expect(hostPage.getByRole('heading', { name: TV_LOBBY_TITLE })).toBeHidden({
                timeout: ROOM_CODE_TIMEOUT_MS,
            });
            const secondRoomId = await waitForTvRoomCodeOtherThan(hostPage, firstRoomId);
            await expectFirstAndSecondPhoneRoles(browser, testInfo.project.name, secondRoomId);
        } finally {
            await safeClosePageAndContext(hostPage, tvContext);
        }
    });
});