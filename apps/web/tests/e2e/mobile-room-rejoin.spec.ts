import { expect, test, type Page } from '@playwright/test';

const STALE_PARTICIPANT_TTL_MS = 5 * 60 * 1000;
const LOBBY_SUBTITLE = 'Enter the 4-digit code from the TV or scan the QR code.';

type StoredResume = {
    roomId: string;
    participantId: string;
    token: string;
    owner: boolean;
};

async function seedMobileHostLayout(page: Page): Promise<void> {
    await page.addInitScript(() => {
        window.localStorage.setItem(
            'youtube-storage',
            JSON.stringify({
                state: {
                    // Phone in TV/player mode auto-creates a host room once the socket opens.
                    layoutMode: 'player',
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

async function waitForInRoomShell(page: Page): Promise<void> {
    const roomCode = page.getByRole('button', {
        name: /Room QR code\. Opens room settings\./,
    });
    const bottomNav = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(roomCode.or(bottomNav).first()).toBeVisible({ timeout: 90_000 });
}

async function waitForJoinLobby(page: Page): Promise<void> {
    const mobileMode = page.getByRole('button', {
        name: /Search, queue, and playback controls/,
    });
    if (await mobileMode.isVisible()) {
        await mobileMode.click();
    }
    await expect(page.getByRole('heading', { name: 'Join a room' })).toBeVisible({
        timeout: 60_000,
    });
    await expect(page.getByText(LOBBY_SUBTITLE)).toBeVisible();
}

async function joinAsHostViaUi(page: Page): Promise<StoredResume> {
    await page.goto('/en');
    await waitForInRoomShell(page);
    const resume = await readStoredResume(page);
    expect(resume).toBeTruthy();
    return resume!;
}

async function openSettings(page: Page): Promise<void> {
    const roomSettingsEntry = page.getByRole('button', {
        name: /Room QR code\. Opens room settings\./,
    });
    if (await roomSettingsEntry.isVisible()) {
        await roomSettingsEntry.click();
        return;
    }
    await page.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
}

async function assertHostSession(page: Page): Promise<StoredResume> {
    const resume = await readStoredResume(page);
    expect(resume).toBeTruthy();
    expect(resume!.owner).toBe(true);
    await openSettings(page);
    await expect(page.getByRole('button', { name: 'Close Room' })).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Lock room' })).toBeVisible();
    await expect(page.getByText('Host', { exact: true })).toBeAttached();
    await waitForInRoomShell(page);
    return resume!;
}

async function leaveRoomFromSettings(page: Page): Promise<void> {
    await openSettings(page);
    await page.getByRole('button', { name: 'Leave Room' }).click();
    await page.getByRole('button', { name: 'Leave Room' }).last().click();
    await waitForJoinLobby(page);
}

async function enterRoomCode(page: Page, roomId: string): Promise<void> {
    await page.getByLabel('Room code').click();
    await page.keyboard.type(roomId);
    await page.getByRole('button', { name: 'Join room' }).click();
}

test.describe('mobile room resume', () => {
    test.beforeEach(async ({ page }) => {
        await seedMobileHostLayout(page);
    });

    test('reload restores the same host participant', async ({ page }) => {
        const before = await joinAsHostViaUi(page);
        await assertHostSession(page);
        await page.reload();
        await waitForInRoomShell(page);
        const after = await assertHostSession(page);
        expect(after.participantId).toBe(before.participantId);
    });

    test('tab discard keeps storage and auto-rejoins on a new page', async ({ context }) => {
        const first = await context.newPage();
        await seedMobileHostLayout(first);
        const before = await joinAsHostViaUi(first);
        await assertHostSession(first);
        await first.close();

        const second = await context.newPage();
        await seedMobileHostLayout(second);
        await second.goto('/en');
        await waitForInRoomShell(second);
        const after = await assertHostSession(second);
        expect(after.participantId).toBe(before.participantId);
        await second.close();
    });

    test('pagehide and persisted pageshow keeps the same host', async ({ page }) => {
        const before = await joinAsHostViaUi(page);
        await page.evaluate(() => {
            Object.defineProperty(document, 'visibilityState', {
                configurable: true,
                get: () => 'hidden',
            });
            document.dispatchEvent(new Event('visibilitychange'));
            window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
        });
        await page.evaluate(() => {
            Object.defineProperty(document, 'visibilityState', {
                configurable: true,
                get: () => 'visible',
            });
            window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
            document.dispatchEvent(new Event('visibilitychange'));
        });
        const after = await assertHostSession(page);
        expect(after.participantId).toBe(before.participantId);
    });

    test('manual room-code entry resumes instead of minting a new participant', async ({
        page,
    }) => {
        const before = await joinAsHostViaUi(page);
        await leaveRoomFromSettings(page);
        const stored = await readStoredResume(page);
        expect(stored?.participantId).toBe(before.participantId);
        await enterRoomCode(page, before.roomId);
        await waitForInRoomShell(page);
        const after = await assertHostSession(page);
        expect(after.participantId).toBe(before.participantId);
    });

    test('survives an offline period longer than the server grace window', async ({ context }) => {
        test.setTimeout(STALE_PARTICIPANT_TTL_MS + 120_000);
        const page = await context.newPage();
        await seedMobileHostLayout(page);
        const before = await joinAsHostViaUi(page);
        await context.setOffline(true);
        await page.waitForTimeout(STALE_PARTICIPANT_TTL_MS + 10_000);
        await context.setOffline(false);
        await waitForInRoomShell(page);
        const after = await assertHostSession(page);
        expect(after.participantId).toBe(before.participantId);
        await page.close();
    });
});