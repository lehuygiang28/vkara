import { devices, expect, test, type Browser, type Page } from '@playwright/test';

const LOBBY_TITLE = 'Join a room';
const TV_CREATE_LABEL = 'Create new room';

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
                },
                version: 2,
            }),
        );
    });
}

async function waitForTvRoomCode(hostPage: Page): Promise<string> {
    const roomButton = hostPage.getByRole('button', {
        name: /Room QR code\. Opens room settings\./,
    });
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

async function assertPhoneHasHostLockControl(page: Page): Promise<void> {
    await page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('button', { name: 'More' })
        .click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
    await expect(page.getByRole('switch', { name: 'Lock room' })).toBeVisible({
        timeout: 30_000,
    });
}

function deviceContextOptions(projectName: string) {
    const device = projectName === 'iPhone 13' ? devices['iPhone 13'] : devices['Pixel 7'];
    const context = { ...device };
    Reflect.deleteProperty(context, 'defaultBrowserType');
    return context;
}

async function joinPhoneAsFirstGuest(browser: Browser, projectName: string, roomId: string) {
    const guestContext = await browser.newContext(deviceContextOptions(projectName));
    const guestPage = await guestContext.newPage();
    await seedRemoteLayout(guestPage);
    await guestPage.goto('/en');
    await waitForLobbyConnection(guestPage);
    await enterRoomCode(guestPage, roomId);
    await waitForGuestInRoom(guestPage);
    await assertPhoneHasHostLockControl(guestPage);
    return {
        guestPage,
        dispose: async () => {
            await guestContext.close();
        },
    };
}

test.describe('TV room creation paths grant the first phone host', () => {
    test('auto-created TV room', async ({ browser }, testInfo) => {
        const tvContext = await browser.newContext(deviceContextOptions(testInfo.project.name));
        const hostPage = await tvContext.newPage();
        await seedTvPlayerLayout(hostPage, { suppressAutoCreate: false });
        await hostPage.goto('/en');

        const roomId = await waitForTvRoomCode(hostPage);
        const guest = await joinPhoneAsFirstGuest(browser, testInfo.project.name, roomId);
        try {
            await guest.dispose();
        } finally {
            await tvContext.close();
        }
    });

    test('manual TV lobby create (Tạo phòng mới)', async ({ browser }, testInfo) => {
        const tvContext = await browser.newContext(deviceContextOptions(testInfo.project.name));
        const hostPage = await tvContext.newPage();
        await seedTvPlayerLayout(hostPage, { suppressAutoCreate: true });
        await hostPage.goto('/en');

        await expect(hostPage.getByRole('button', { name: TV_CREATE_LABEL })).toBeVisible({
            timeout: 60_000,
        });
        await hostPage.getByRole('button', { name: TV_CREATE_LABEL }).click();
        const roomId = await waitForTvRoomCode(hostPage);

        const guest = await joinPhoneAsFirstGuest(browser, testInfo.project.name, roomId);
        try {
            await guest.dispose();
        } finally {
            await tvContext.close();
        }
    });
});