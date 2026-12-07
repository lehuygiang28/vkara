import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { runCli } from './platform-runtime-support/tests/cli';

const entry = new URL('../scripts/sentry/create-dashboards.ts', import.meta.url);
const base = 'https://sentry.invalid/api/0/organizations/test-org/dashboards/';
const manifest = {
    org: 'test-org',
    regionApi: 'https://sentry.invalid/api/0',
    dashboards: [
        {
            title: 'Overview',
            description: 'App health.',
            projects: [42],
            period: '7d',
            isFavorited: true,
            widgets: [{ title: 'Errors' }],
        },
        { title: 'Queues · production', widgets: [] },
    ],
};

vi.mock('node:fs', async (importOriginal) => {
    const fs = await importOriginal<typeof import('node:fs')>();
    return {
        ...fs,
        readFileSync: (...args: Parameters<typeof fs.readFileSync>) =>
            args[0] === fileURLToPath(new URL('../scripts/sentry/dashboards.json', import.meta.url))
                ? JSON.stringify(manifest)
                : fs.readFileSync(...args),
    };
});

function runDashboards(token: string | undefined) {
    vi.stubEnv('SENTRY_AUTH_TOKEN', token);
    return runCli(entry, fileURLToPath(entry), () => import('../scripts/sentry/create-dashboards'));
}

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

it.each([undefined, '  '])(
    'exits before making a request with an absent or blank token (%j)',
    async (token) => {
        const fetch = vi.fn<typeof globalThis.fetch>();
        vi.stubGlobal('fetch', fetch);

        expect(await runDashboards(token)).toMatchObject({
            status: 1,
            stdout: '',
            stderr: expect.stringContaining('Missing SENTRY_AUTH_TOKEN'),
        });
        expect(fetch).not.toHaveBeenCalled();
    },
);

it('updates scoped dashboards, migrates legacy dashboards only to production, and creates missing ones', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (_url, init) => {
        if (!init?.method) {
            return Response.json([
                { id: 'legacy-overview', title: 'Overview' },
                { id: 'scoped-queues', title: 'Queues · production' },
            ]);
        }
        if (typeof init.body !== 'string') throw new Error('Expected JSON dashboard payload');
        const { title } = JSON.parse(init.body);
        return Response.json(
            { id: `saved-${title}`, title },
            { status: init.method === 'POST' ? 201 : 200 },
        );
    });
    vi.stubGlobal('fetch', fetch);

    const result = await runDashboards(' fake-token ');

    expect(result).toMatchObject({ status: 0, stderr: '' });
    expect(fetch).toHaveBeenNthCalledWith(1, `${base}?per_page=100`, {
        headers: { Authorization: 'Bearer fake-token' },
    });
    expect(
        fetch.mock.calls.slice(1).map(([url, request]) => ({
            url,
            method: request?.method,
            headers: request?.headers,
            body: JSON.parse(String(request?.body)),
        })),
    ).toEqual([
        {
            url: base,
            method: 'POST',
            headers: { Authorization: 'Bearer fake-token', 'Content-Type': 'application/json' },
            body: {
                title: 'Overview · development',
                description: 'App health. Filtered to Sentry environment=development.',
                projects: [42],
                period: '7d',
                environment: ['development'],
                isFavorited: false,
                widgets: [{ title: 'Errors' }],
            },
        },
        {
            url: `${base}legacy-overview/`,
            method: 'PUT',
            headers: { Authorization: 'Bearer fake-token', 'Content-Type': 'application/json' },
            body: {
                title: 'Overview · production',
                description: 'App health. Filtered to Sentry environment=production.',
                projects: [42],
                period: '7d',
                environment: ['production'],
                isFavorited: true,
                widgets: [{ title: 'Errors' }],
            },
        },
        ...['development', 'production'].map((environment) => ({
            url: environment === 'production' ? `${base}scoped-queues/` : base,
            method: environment === 'production' ? 'PUT' : 'POST',
            headers: { Authorization: 'Bearer fake-token', 'Content-Type': 'application/json' },
            body: {
                title: `Queues · ${environment}`,
                description: `Filtered to Sentry environment=${environment}.`,
                projects: [-1],
                period: '24h',
                environment: [environment],
                isFavorited: false,
                widgets: [],
            },
        })),
    ]);
    expect(result.stdout).toContain('[created] Overview · development');
    expect(result.stdout).toContain('[updated] Overview · production');
    expect(result.stdout).toContain(
        '/dashboard/saved-Overview · production/?environment=production',
    );
});

it('reports a failed list response without attempting writes', async () => {
    const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(new Response('forbidden', { status: 403 }));
    vi.stubGlobal('fetch', fetch);

    await expect(runDashboards('fake-token')).rejects.toThrow(
        'List dashboards failed: 403 forbidden',
    );
    expect(fetch).toHaveBeenCalledTimes(1);
});

it('reports a failed write and stops before publishing the next environment', async () => {
    const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(Response.json([]))
        .mockResolvedValueOnce(new Response('invalid widget', { status: 400 }));
    vi.stubGlobal('fetch', fetch);

    await expect(runDashboards('fake-token')).rejects.toThrow(
        'POST Overview · development failed: 400\ninvalid widget',
    );
    expect(fetch).toHaveBeenCalledTimes(2);
});
