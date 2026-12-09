import { defineConfig, devices } from '@playwright/test';

const WEB_PORT = Number(process.env.VKARA_E2E_WEB_PORT ?? 3100);
const API_PORT = Number(process.env.VKARA_E2E_API_PORT ?? 8100);

export default defineConfig({
    testDir: '.',
    testMatch: ['mobile-room-rejoin.spec.ts', 'tv-first-phone-host.spec.ts'],
    fullyParallel: false,
    workers: 1,
    forbidOnly: Boolean(process.env.CI),
    retries: process.env.CI ? 1 : 0,
    reporter: [['list']],
    timeout: 300_000,
    use: {
        baseURL: `http://127.0.0.1:${WEB_PORT}`,
        trace: 'on-first-retry',
    },
    projects: [
        {
            name: 'iPhone 13',
            use: { ...devices['iPhone 13'], browserName: 'chromium' },
        },
        {
            name: 'Pixel 7',
            use: { ...devices['Pixel 7'], browserName: 'chromium' },
        },
    ],
    webServer: [
        {
            command: `bash -lc 'cd ../../../../apps/api && REDIS_HOST=127.0.0.1 REDIS_PORT=${process.env.REDIS_PORT ?? 6379} PORT=${API_PORT} bun run ./src/index.ts'`,
            url: `http://127.0.0.1:${API_PORT}/health`,
            reuseExistingServer: !process.env.CI,
            timeout: 120_000,
        },
        {
            command: `bash -lc 'cd ../../../../ && NEXT_PUBLIC_WS_URL=ws://127.0.0.1:${API_PORT}/ws NEXT_PUBLIC_API_URL=http://127.0.0.1:${API_PORT} NEXT_PUBLIC_APP_URL=http://127.0.0.1:${WEB_PORT} bun run --cwd apps/web dev -- -p ${WEB_PORT}'`,
            url: `http://127.0.0.1:${WEB_PORT}`,
            reuseExistingServer: !process.env.CI,
            timeout: 300_000,
        },
    ],
});