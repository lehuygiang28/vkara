import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { runCli } from './platform-runtime-support/tests/cli';

const entry = new URL('../scripts/sentry/test-error-recovery.mjs', import.meta.url);
const base = 'http://localhost:3000';
const playwright = vi.hoisted(() => ({ launch: vi.fn() }));

vi.mock('node:module', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:module')>();
    return {
        ...actual,
        createRequire: (filename: string | URL) =>
            String(filename) === new URL('../apps/api/package.json', import.meta.url).href
                ? (name: string) => {
                      if (name !== 'playwright') throw new Error(`Unexpected dependency: ${name}`);
                      return { chromium: playwright };
                  }
                : actual.createRequire(filename),
    };
});

function browserFixture({ softAt = 1200, hardAt = 5100, retrying = true } = {}) {
    let clock = 100_000;
    let elapsed = 0;
    let target = `${base}/`;
    let mode: string | null = null;
    const url = () => (mode === 'hard' && elapsed >= hardAt ? `${base}/` : target);
    const storage = new Map<string, string>();
    const close = vi.fn();
    const goto = vi.fn(async (destination: string) => {
        target = destination;
        mode = new URL(destination).searchParams.get('mode');
        elapsed = 0;
        if (mode) storage.set('vkara_error_recovery', mode);
    });
    const waitForTimeout = async (ms: number) => {
        elapsed += ms;
        clock += ms;
    };

    async function evaluate<T>(callback: () => T): Promise<T> {
        if (mode && elapsed === 150) throw new Error('Navigation replaced the execution context');
        const phase =
            mode === 'soft'
                ? retrying && elapsed < softAt
                    ? 'retrying'
                    : null
                : elapsed >= hardAt
                  ? null
                  : elapsed >= hardAt - 900
                    ? 'redirecting'
                    : 'retrying';
        const el = phase ? { getAttribute: () => phase, querySelector: () => ({}) } : null;
        vi.stubGlobal('document', { querySelector: () => el });
        vi.stubGlobal('location', new URL(url()));
        vi.stubGlobal('sessionStorage', {
            getItem: (key: string) => storage.get(key) ?? null,
            removeItem: (key: string) => storage.delete(key),
        });
        try {
            return callback();
        } finally {
            vi.unstubAllGlobals();
        }
    }

    playwright.launch.mockResolvedValue({
        close,
        newPage: async () => ({
            goto,
            url,
            waitForTimeout,
            evaluate,
            locator: (selector: string) => ({
                count: async () =>
                    Number(
                        selector === '#e2e-soft-recovered' && mode === 'soft' && elapsed >= softAt,
                    ),
            }),
        }),
    });

    async function run() {
        const now = vi.spyOn(Date, 'now').mockImplementation(() => clock);
        try {
            return await runCli(
                entry,
                fileURLToPath(entry),
                () => import('../scripts/sentry/test-error-recovery.mjs'),
            );
        } finally {
            now.mockRestore();
        }
    }

    return { run, goto, close };
}

it('reports a soft retry and hard redirect, tolerating navigation interruptions', async () => {
    const browser = browserFixture();
    const result = await browser.run();

    expect(result).toMatchObject({ status: 0, stderr: '' });
    expect(JSON.parse(result.stdout)).toEqual({
        results: [
            expect.objectContaining({
                test: 'soft',
                ok: true,
                softMs: 1200,
                sawSoftRetrying: true,
                softUrl: expect.stringContaining('mode=soft'),
                softSamples: expect.arrayContaining([
                    expect.objectContaining({
                        phase: 'retrying',
                        hasSpinner: true,
                        bucket: 'soft',
                    }),
                ]),
            }),
            expect.objectContaining({
                test: 'hard',
                ok: true,
                hardMs: 5100,
                sawHardRetrying: true,
                sawHardRedirecting: true,
                hardUrl: `${base}/`,
            }),
        ],
    });
    expect(browser.goto).toHaveBeenCalledTimes(3);
    expect(browser.close).toHaveBeenCalledOnce();
});

it.each([
    { options: { softAt: 600 }, soft: false, hard: true },
    { options: { softAt: 4500 }, soft: false, hard: true },
    { options: { retrying: false }, soft: false, hard: true },
    { options: { hardAt: 2400 }, soft: true, hard: false },
    { options: { hardAt: 15_300 }, soft: true, hard: false },
])('exits nonzero when the recovery contract fails: $options', async ({ options, soft, hard }) => {
    const browser = browserFixture(options);
    const result = await browser.run();

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
        results: [
            { test: 'soft', ok: soft },
            { test: 'hard', ok: hard },
        ],
    });
    expect(browser.close).toHaveBeenCalledOnce();
});

it('fails with a phase-specific timeout when soft recovery never arrives', async () => {
    await expect(browserFixture({ softAt: Infinity }).run()).rejects.toThrow(
        'Timeout waiting for soft recovered after 15000ms',
    );
});
