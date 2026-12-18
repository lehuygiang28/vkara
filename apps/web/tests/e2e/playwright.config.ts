import { defineConfig, devices } from '@playwright/test';

const WEB_PORT = Number(process.env.VKARA_E2E_WEB_PORT ?? 3100);
const API_PORT = Number(process.env.VKARA_E2E_API_PORT ?? 8100);
const CI = Boolean(process.env.CI);
const evidence = process.env.VKARA_E2E_EVIDENCE;
const isolatedWeb = process.env.VKARA_E2E_WEB_DIR;
const output = `../../node_modules/.cache/vkara-e2e/${WEB_PORT}`;
const webEnv = {
    NEXT_PUBLIC_APP_URL: `http://127.0.0.1:${WEB_PORT}`,
    NEXT_PUBLIC_API_URL: `http://127.0.0.1:${API_PORT}`,
    NEXT_PUBLIC_WS_URL: `ws://127.0.0.1:${API_PORT}/ws`,
};

export default defineConfig({
    testDir: '.',
    testMatch: '**/*.spec.ts',
    fullyParallel: true,
    // Parallel room creation shares a non-atomic room-code allocator.
    workers: 1,
    forbidOnly: CI,
    retries: 0,
    reporter: CI ? [['list'], ['blob', { outputDir: `${output}/blob-report` }]] : [['list']],
    outputDir: evidence ?? `${output}/results`,
    timeout: 180_000,
    use: {
        baseURL: webEnv.NEXT_PUBLIC_APP_URL,
        trace: evidence ? 'on' : 'retain-on-failure',
        screenshot: evidence ? 'only-on-failure' : 'off',
    },
    projects: [
        {
            name: 'iPhone 13',
            use: { ...devices['iPhone 13'], browserName: 'webkit' },
        },
        {
            name: 'Pixel 7',
            use: { ...devices['Pixel 7'], browserName: 'chromium' },
        },
    ],
    webServer: [
        {
            cwd: '../../../api',
            command: isolatedWeb
                ? 'bun --no-env-file run ./src/index.ts'
                : 'bun run ./src/index.ts',
            env: {
                REDIS_HOST: process.env.REDIS_HOST ?? '127.0.0.1',
                REDIS_PORT: process.env.REDIS_PORT ?? '6379',
                PORT: String(API_PORT),
                ...(isolatedWeb ? { API_BIND_HOST: '127.0.0.1' } : {}),
            },
            url: `http://127.0.0.1:${API_PORT}/health`,
            timeout: 120_000,
        },
        {
            cwd: isolatedWeb ?? '../..',
            command: isolatedWeb
                ? `node ./node_modules/.bin/next dev --hostname 127.0.0.1 -p ${WEB_PORT}`
                : `bun run dev -p ${WEB_PORT}`,
            env: webEnv,
            url: `${webEnv.NEXT_PUBLIC_APP_URL}/en`,
            timeout: 300_000,
        },
    ],
});
