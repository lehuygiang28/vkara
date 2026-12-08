import { devices, expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Remote-layout phone as guest (bug surface). TV/player host runs in a separate
 * browser context. Remote layout cannot create/own a room in the UI (no Create Room
 * on the join lobby; settings omits create on remote).
 */
const STALE_PARTICIPANT_TTL_MS = 5 * 60 * 1000;
const LOBBY_TITLE = 'Join a room';
const LOBBY_SUBTITLE = 'Enter the 4-digit code from the TV or scan the QR code.';

type StoredResume = {
    roomId: string;
    participantId: string;
    token: string;
    owner: boolean;
};

type HostGuestFixture = {
    hostPage: Page;
    guestPage: Page;
    roomId: string;
    guestBefore: StoredResume;
    dispose: () => Promise<void>;
};

async function seedTvHostLayout(page: Page): Promise<void> {
    await page.addInitScript(() => {
        window.localStorage.setItem(
            'youtube-storage',
            JSON.stringify({
                state: {
                    layoutMode: 'player',
                    layoutModeSource: 'user',
                    currentTab: 'search',
                },
                version: 2,
            }),
        );
    });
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

async function readStoredResume(page: Page): Promise<StoredResume | null> {
    return page.evaluate(() => {
        for (let index = 0; index < window.localStorage.length; index += 1) {
            const key = window.localStorage.key(index);
            if (!key?.startsWith('vkara-room-resume:')) continue;
            const roomId = key.slice('vkara-room-resume:'.length);
            const raw = window.localStorage.getItem(key);
            if (!raw) continue;
            try {
                const entry = JSON.parse(raw) as {
                    participantId?: string;
                    token?: string;
                    owner?: boolean;
                };
                if (entry.participantId && entry.token && typeof entry.owner === 'boolean') {
                    return {
                        roomId,
                        participantId: entry.participantId,
                        token: entry.token,
                        owner: entry.owner,
                    };
                }
            } catch {
                return null;
            }
        }
        return null;
    });
}

async function waitForTvRoom(hostPage: Page): Promise<string> {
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
    await expect(page.getByText(LOBBY_SUBTITLE)).toBeVisible();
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

async function waitForGuestRoomSession(page: Page): Promise<void> {
    await expect(page.getByRole('button', { name: 'Join room' })).toBeHidden({
        timeout: 120_000,
    });
    await waitForRemoteInRoom(page);
}

async function waitForRemoteInRoom(page: Page): Promise<void> {
    await expect(page.getByRole('heading', { name: LOBBY_TITLE })).toBeHidden({
        timeout: 120_000,
    });
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
}

async function enterRoomCode(page: Page, roomId: string): Promise<void> {
    const roomCodeInput = page.locator('#lobby-join-room-id');
    await roomCodeInput.click();
    await roomCodeInput.fill(roomId);
    const joinButton = page.getByRole('button', { name: 'Join room' });
    await expect(joinButton).toBeEnabled({ timeout: 120_000 });
    await joinButton.click();
}

async function joinRemoteGuest(page: Page, roomId: string): Promise<StoredResume> {
    await page.goto('/en');
    await waitForLobbyConnection(page);
    await enterRoomCode(page, roomId);
    await waitForGuestRoomSession(page);
    const resume = await readStoredResume(page);
    expect(resume).toBeTruthy();
    expect(resume!.owner).toBe(false);
    expect(resume!.roomId).toBe(roomId);
    return resume!;
}

async function assertRemoteGuestIdentity(
    page: Page,
    expected: StoredResume,
): Promise<StoredResume> {
    await waitForGuestRoomSession(page);
    const resume = await readStoredResume(page);
    expect(resume).toBeTruthy();
    expect(resume!.participantId).toBe(expected.participantId);
    expect(resume!.owner).toBe(false);
    expect(resume!.roomId).toBe(expected.roomId);
    return resume!;
}

async function setStoredLayoutMode(page: Page, layoutMode: 'player' | 'remote'): Promise<void> {
    await page.evaluate((mode) => {
        const raw = window.localStorage.getItem('youtube-storage');
        const parsed = raw
            ? (JSON.parse(raw) as { state?: Record<string, unknown>; version?: number })
            : { state: {}, version: 2 };
        parsed.state = {
            ...(parsed.state ?? {}),
            layoutMode: mode,
            layoutModeSource: 'user',
            currentTab: 'search',
        };
        parsed.version = 2;
        window.localStorage.setItem('youtube-storage', JSON.stringify(parsed));
    }, layoutMode);
}

async function leaveRemoteRoom(page: Page): Promise<void> {
    await page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('button', { name: 'More' })
        .click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Leave Room' }).click();
    await page.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByRole('heading', { name: LOBBY_TITLE })).toBeVisible({
        timeout: 30_000,
    });
}

async function expectLobbyStaysAfterReload(page: Page): Promise<void> {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(10_000);
    await expect(page.getByRole('heading', { name: LOBBY_TITLE })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeHidden();
}

async function assertTvGuestCount(hostPage: Page, expectedDevices: number | RegExp): Promise<void> {
    const roomButton = hostPage.getByRole('button', {
        name: /Room QR code\. Opens room settings\./,
    });
    const settingsHeading = hostPage.getByRole('heading', { name: 'Settings' });
    if (!(await settingsHeading.isVisible())) {
        await roomButton.click();
        await expect(settingsHeading).toBeVisible({ timeout: 30_000 });
    }
    const summary = hostPage.getByText(
        expectedDevices instanceof RegExp
            ? expectedDevices
            : new RegExp(`^${expectedDevices} devices · \\d+ online$`),
    );
    await expect(summary).toBeVisible({ timeout: 30_000 });
}

function deviceContextOptions(projectName: string) {
    const device = projectName === 'iPhone 13' ? devices['iPhone 13'] : devices['Pixel 7'];
    const context = { ...device };
    Reflect.deleteProperty(context, 'defaultBrowserType');
    return context;
}

async function createHostAndGuest(
    browser: Browser,
    projectName: string,
): Promise<HostGuestFixture> {
    const contextOptions = deviceContextOptions(projectName);
    const tvContext = await browser.newContext(contextOptions);
    const guestContext = await browser.newContext(contextOptions);
    const hostPage = await tvContext.newPage();
    const guestPage = await guestContext.newPage();
    await seedTvHostLayout(hostPage);
    await seedRemoteLayout(guestPage);
    await hostPage.goto('/en');
    const roomId = await waitForTvRoom(hostPage);
    const guestBefore = await joinRemoteGuest(guestPage, roomId);
    return {
        hostPage,
        guestPage,
        roomId,
        guestBefore,
        dispose: async () => {
            await guestContext.close();
            await tvContext.close();
        },
    };
}

test.describe('remote guest room resume', () => {
    test('reload keeps the same guest participant', async ({ browser }, testInfo) => {
        const fx = await createHostAndGuest(browser, testInfo.project.name);
        try {
            await assertRemoteGuestIdentity(fx.guestPage, fx.guestBefore);
            await fx.guestPage.reload({ waitUntil: 'domcontentloaded' });
            await waitForGuestRoomSession(fx.guestPage);
            const after = await assertRemoteGuestIdentity(fx.guestPage, fx.guestBefore);
            expect(after.participantId).toBe(fx.guestBefore.participantId);
            await assertTvGuestCount(fx.hostPage, 2);
        } finally {
            await fx.dispose();
        }
    });

    test('tab discard auto-rejoins the guest on a new page', async ({ browser }, testInfo) => {
        const fx = await createHostAndGuest(browser, testInfo.project.name);
        const guestContext = fx.guestPage.context();
        try {
            await assertRemoteGuestIdentity(fx.guestPage, fx.guestBefore);
            await fx.guestPage.close();

            const guestPage = await guestContext.newPage();
            await seedRemoteLayout(guestPage);
            await guestPage.goto('/en');
            await waitForGuestRoomSession(guestPage);
            const after = await assertRemoteGuestIdentity(guestPage, fx.guestBefore);
            expect(after.participantId).toBe(fx.guestBefore.participantId);
            await assertTvGuestCount(fx.hostPage, 2);
        } finally {
            await fx.dispose();
        }
    });

    test('pagehide with persisted pageshow keeps the same guest', async ({ browser }, testInfo) => {
        const fx = await createHostAndGuest(browser, testInfo.project.name);
        try {
            await assertRemoteGuestIdentity(fx.guestPage, fx.guestBefore);
            await fx.guestPage.evaluate(() => {
                Object.defineProperty(document, 'visibilityState', {
                    configurable: true,
                    get: () => 'hidden',
                });
                document.dispatchEvent(new Event('visibilitychange'));
                window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
            });
            await fx.guestPage.evaluate(() => {
                Object.defineProperty(document, 'visibilityState', {
                    configurable: true,
                    get: () => 'visible',
                });
                window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
                document.dispatchEvent(new Event('visibilitychange'));
            });
            const after = await assertRemoteGuestIdentity(fx.guestPage, fx.guestBefore);
            expect(after.participantId).toBe(fx.guestBefore.participantId);
            await assertTvGuestCount(fx.hostPage, 2);
        } finally {
            await fx.dispose();
        }
    });

    test('manual room-code re-entry without leaving resumes the guest', async ({
        browser,
    }, testInfo) => {
        const fx = await createHostAndGuest(browser, testInfo.project.name);
        const guestContext = fx.guestPage.context();
        try {
            await assertRemoteGuestIdentity(fx.guestPage, fx.guestBefore);
            await fx.guestPage.close();

            const coldPage = await guestContext.newPage();
            await seedRemoteLayout(coldPage);
            await coldPage.goto('/en');
            const stored = await readStoredResume(coldPage);
            expect(stored?.participantId).toBe(fx.guestBefore.participantId);
            if (await coldPage.getByRole('heading', { name: LOBBY_TITLE }).isVisible()) {
                await enterRoomCode(coldPage, fx.roomId);
            }
            const after = await assertRemoteGuestIdentity(coldPage, fx.guestBefore);
            expect(after.participantId).toBe(fx.guestBefore.participantId);
            await assertTvGuestCount(fx.hostPage, 2);
        } finally {
            await fx.dispose();
        }
    });

    test('guest past offline grace is denied rejoin (by design)', async ({ browser }, testInfo) => {
        test.setTimeout(STALE_PARTICIPANT_TTL_MS + 180_000);
        const fx = await createHostAndGuest(browser, testInfo.project.name);
        const guestContext = fx.guestPage.context();
        try {
            await assertRemoteGuestIdentity(fx.guestPage, fx.guestBefore);
            await fx.guestPage.close();
            await fx.hostPage.waitForTimeout(STALE_PARTICIPANT_TTL_MS + 15_000);

            const guestPage = await guestContext.newPage();
            await seedRemoteLayout(guestPage);
            await guestPage.goto('/en');
            await waitForLobbyConnection(guestPage);
            await enterRoomCode(guestPage, fx.roomId);
            await waitForGuestRoomSession(guestPage);
            const after = await readStoredResume(guestPage);
            expect(after).toBeTruthy();
            expect(after!.participantId).not.toBe(fx.guestBefore.participantId);
            // Expired seat may still be listed until background prune.
            await assertTvGuestCount(fx.hostPage, /^(2|3) devices · \d+ online$/);
        } finally {
            await fx.dispose();
        }
    });

    test('remote owner stays in the lobby after explicit leave and reload', async ({
        browser,
    }, testInfo) => {
        const context = await browser.newContext(deviceContextOptions(testInfo.project.name));
        const page = await context.newPage();
        try {
            await page.goto('/en');
            await setStoredLayoutMode(page, 'player');
            await page.reload({ waitUntil: 'domcontentloaded' });
            await expect(
                page.getByRole('button', { name: /Room QR code\. Opens room settings\./ }),
            ).toBeVisible({ timeout: 90_000 });
            await setStoredLayoutMode(page, 'remote');
            await page.reload({ waitUntil: 'domcontentloaded' });
            await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible({
                timeout: 60_000,
            });
            await leaveRemoteRoom(page);
            await expectLobbyStaysAfterReload(page);
        } finally {
            await context.close();
        }
    });

    test('remote guest stays in the lobby after explicit leave and reload', async ({
        browser,
    }, testInfo) => {
        const fx = await createHostAndGuest(browser, testInfo.project.name);
        try {
            await leaveRemoteRoom(fx.guestPage);
            await expectLobbyStaysAfterReload(fx.guestPage);
        } finally {
            await fx.dispose();
        }
    });
});
