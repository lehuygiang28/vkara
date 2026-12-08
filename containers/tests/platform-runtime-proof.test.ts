import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { expect, it, vi, type TestContext } from 'vitest';
import { runCli } from './helpers/cli';

function proof({ onTestFinished }: TestContext) {
    const root = mkdtempSync(join(tmpdir(), 'vkara-runtime-proof-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    function write(file: string, contents: string) {
        const dest = join(root, file);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, contents);
    }
    write(
        'apps/web/Dockerfile',
        'FROM oven/bun:1.4.4-alpine AS builder\nFROM node:22.23.4-alpine\n',
    );
    write('apps/api/Dockerfile', 'FROM oven/bun:1.4.4-alpine\n');
    write('package.json', '{"packageManager":"bun@1.4.4"}');
    mkdirSync(join(root, '.github/workflows'), { recursive: true });
    for (const file of ['README.md', 'docs/vi/README.md']) {
        write(file, 'Bun \u2265 1.4.4; Node 22.23.4, 24.22.1, 26.12.1');
    }

    const requests: string[] = [];
    return {
        root,
        write,
        requests,
        async run({
            nodeVersion = '22.23.4',
            compiled,
            runtimeFails = false,
            registryFault,
        }: {
            nodeVersion?: string | null;
            compiled?: string;
            runtimeFails?: boolean;
            registryFault?: (url: URL) => Response | undefined;
        } = {}) {
            const spawnSync = vi.fn((command: string, args: string[]) => {
                if (command === 'docker') {
                    expect(args).toEqual(['info']);
                    return { error: new Error('docker not installed') };
                }
                expect(command).toBe('podman');
                if (args[0] === 'info') return { status: compiled ? 0 : 1 };
                expect(compiled).toBeDefined();
                if (args[2] === '--entrypoint') {
                    expect(args.slice(0, -1)).toEqual([
                        'run',
                        '--rm',
                        '--entrypoint',
                        'sh',
                        'docker.io/oven/bun:1.4.4-alpine',
                        '-c',
                    ]);
                    expect(args.at(-1)).toContain('bun build /tmp/v.ts --compile --target bun');
                    if (runtimeFails) return { status: 127, stderr: 'compiler unavailable\n' };
                    return { status: 0, stdout: `compiled\n${compiled}\n` };
                }
                if (args[2] === 'docker.io/oven/bun:1.4.4-alpine') {
                    expect(args).toEqual(['run', '--rm', args[2], 'bun', '--version']);
                    return { status: 0, stdout: 'notice\n1.4.4\n' };
                }
                expect(args).toEqual([
                    'run',
                    '--rm',
                    'docker.io/library/node:22.23.4-alpine',
                    'node',
                    '-p',
                    'process.version',
                ]);
                if (runtimeFails) return { status: 125, stderr: 'image unavailable\n' };
                return { status: 0, stdout: 'v22.23.4\n' };
            });
            vi.doMock('node:child_process', () => ({ spawnSync }));
            vi.stubGlobal('Bun', {
                file: (path: string) => ({ text: () => readFile(path, 'utf8') }),
                gunzipSync,
            });
            vi.stubGlobal('fetch', async (input: string, options?: RequestInit) => {
                const url = new URL(input);
                requests.push(url.href);
                const fault = registryFault?.(url);
                if (fault) return fault;
                if (url.origin === 'https://auth.docker.io' && url.pathname === '/token') {
                    expect(['repository:oven/bun:pull', 'repository:library/node:pull']).toContain(
                        url.searchParams.get('scope'),
                    );
                    expect(url.searchParams.get('service')).toBe('registry.docker.io');
                    return Response.json({ token: 'offline-token' });
                }
                expect(url.origin).toBe('https://registry-1.docker.io');
                const headers = new Headers(options?.headers);
                expect(headers.get('Authorization')).toBe('Bearer offline-token');
                const [, api, org, image, endpoint, ref] = url.pathname.split('/');
                expect(api).toBe('v2');
                expect(['oven/bun', 'library/node']).toContain(`${org}/${image}`);
                const bun = image === 'bun';
                const current = bun ? '1.4.4-alpine' : '22.23.4-alpine';
                const previous = bun ? ['1.3.13', '1.3.13-alpine'] : ['22-alpine'];
                if (endpoint === 'manifests') {
                    expect(headers.get('Accept')).toMatch(/application\/vnd\.oci\.image\.index/);
                    if (bun && ref === current)
                        return Response.json({
                            manifests: [
                                {
                                    digest: 'sha256:arm64',
                                    platform: { os: 'linux', architecture: 'arm64' },
                                },
                                {
                                    digest: 'sha256:windows',
                                    platform: { os: 'windows', architecture: 'amd64' },
                                },
                                {
                                    digest: 'sha256:amd64',
                                    platform: { os: 'linux', architecture: 'amd64' },
                                },
                            ],
                        });
                    if ((bun && ref === 'sha256:amd64') || (!bun && ref === current)) {
                        return Response.json({ config: { digest: 'sha256:current' } });
                    }
                    if (ref && previous.includes(ref))
                        return Response.json({ config: { digest: 'sha256:previous' } });
                }
                if (
                    endpoint === 'blobs' &&
                    ['sha256:current', 'sha256:previous'].includes(ref ?? '')
                ) {
                    const version =
                        ref === 'sha256:previous'
                            ? bun
                                ? '1.3.13'
                                : '22.23.3'
                            : bun
                              ? '1.4.4-alpine'
                              : nodeVersion;
                    const config = bun
                        ? {
                              Labels: {
                                  'org.opencontainers.image.version': version,
                                  'org.opencontainers.image.revision': 'fixture-revision',
                              },
                          }
                        : {
                              Env: version
                                  ? ['PATH=/usr/bin', `NODE_VERSION=${version}`]
                                  : ['PATH=/usr/bin'],
                          };
                    const json = JSON.stringify({ config });
                    return new Response(bun ? new Uint8Array(gzipSync(json)) : json);
                }
                throw new Error(`unexpected fixture request: ${url.href}`);
            });

            const file = 'scripts/prove-container-runtimes.mjs';
            try {
                const result = await runCli(
                    new URL(`../../${file}`, import.meta.url),
                    join(root, file),
                    () => import('../../scripts/prove-container-runtimes.mjs'),
                );
                return { ...result, runtimeCalls: spawnSync.mock.calls };
            } finally {
                vi.unstubAllGlobals();
                vi.doUnmock('node:child_process');
            }
        },
    };
}

it('proves unique pins from an amd64 index and a single manifest without a runtime', async (ctx) => {
    const fixture = proof(ctx);
    const result = await fixture.run();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(
        'ok oven/bun:1.4.4-alpine image=1.4.4-alpine revision=fixture-revision digest=sha256:amd64',
    );
    expect(result.stdout).toContain('ok library/node:22.23.4-alpine image=22.23.4');
    expect(result.stdout).toContain('previous library/node:22-alpine image=22.23.3');
    expect(result.stdout).toContain('container runtime: not available');
    expect(result.stdout).toMatch(/\nproof ok$/);
    expect(
        fixture.requests.filter((url) => url.endsWith('/oven/bun/manifests/1.4.4-alpine')),
    ).toHaveLength(1);
});

it('rejects stale pins before registry or runtime checks', async (ctx) => {
    const fixture = proof(ctx);
    fixture.write('apps/api/Dockerfile', 'FROM oven/bun:1.3.13\n');
    const result = await fixture.run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
        'apps/api/Dockerfile: bun tag 1.3.13: 1.3.13 is below the patched Bun floor 1.4.4',
    );
    expect(fixture.requests).toEqual([]);
    expect(result.runtimeCalls).toEqual([]);
});

it('rejects a missing web image, a prerelease Bun pin, and unsupported or stale Node lines', async (ctx) => {
    const fixture = proof(ctx);
    rmSync(join(fixture.root, 'apps/web/Dockerfile'));
    fixture.write('apps/api/Dockerfile', 'FROM oven/bun:1.4.4-rc.1\n');
    fixture.write('containers/node.Dockerfile', 'FROM node:23.9.0\nFROM node:24.22.0-slim\n');

    const result = await fixture.run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('apps/web/Dockerfile: web image is missing');
    expect(result.stderr).toContain('bun tag 1.4.4-rc.1: tag is not a full x.y.z release');
    expect(result.stderr).toContain('node tag 23.9.0: Node 23.x is outside');
    expect(result.stderr).toContain(
        'node tag 24.22.0-slim: 24.22.0 is below the patched Node floor 24.22.1',
    );
    expect(fixture.requests).toEqual([]);
    expect(result.runtimeCalls).toEqual([]);
});

it('reports stale release requirements from build configuration and documentation together', async (ctx) => {
    const fixture = proof(ctx);
    fixture.write('containers/aio/Dockerfile', 'FROM alpine:3\n');
    fixture.write('apps/web/Dockerfile', 'FROM oven/bun:1.4.4-alpine\n');
    fixture.write('package.json', '{}');
    fixture.write('vercel.json', '{"bunVersion":"1.3.x"}');
    fixture.write('docs/standalone-tv-deployment.md', 'Bun \u2265 1.3.13');
    fixture.write('README.md', 'Node 22.23.4');
    fixture.write(
        '.github/workflows/build.yml',
        `jobs:
  build:
    steps:
      - name: Compile
        run: bun run build
      - uses: oven-sh/setup-bun@v2
        with:
          bun-version: '1.3.13'
      - uses: oven-sh/setup-bun@v2
      - uses: actions/setup-node@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22-alpine'
      - uses: actions/setup-node@v4
        with:
          node-version: '24.22.1'
      - uses: oven-sh/setup-bun@v2
        with:
          bun-version: '1.4.4'
  release:
    runs-on: ubuntu-latest
`,
    );
    const result = await fixture.run();
    expect(result.status).toBe(1);
    for (const diagnostic of [
        'containers/aio/Dockerfile: missing an oven/bun image pin',
        'apps/web/Dockerfile: production web image has no node pin',
        'package.json: packageManager (missing):',
        'vercel.json: bunVersion 1.3.x must be 1.4.x',
        'docs/standalone-tv-deployment.md: documented Bun minimum 1.3.13:',
        'README.md: documented Bun minimum (missing):',
        'documented Node releases must name 22.23.4, 24.22.1, 26.12.1 (missing 24.22.1, 26.12.1)',
        '.github/workflows/build.yml: setup-bun has no bun-version pin',
        '.github/workflows/build.yml: bun-version 1.3.13:',
        '.github/workflows/build.yml: setup-node has no node-version pin',
        '.github/workflows/build.yml: node-version 22-alpine:',
    ]) {
        expect(result.stderr).toContain(diagnostic);
    }
    expect(result.stderr).not.toContain('bun-version 1.4.4:');
    expect(result.stderr).not.toContain('node-version 24.22.1:');
    expect(fixture.requests).toEqual([]);
    expect(result.runtimeCalls).toEqual([]);
});

it.for(['22.23.3', null])(
    'fails the proof for advertised Node release %s',
    async (nodeVersion, ctx) => {
        const result = await proof(ctx).run({ nodeVersion });
        expect(result.status).toBe(1);
        expect(result.stdout).toContain('container runtime: not available');
        expect(result.stderr).toContain(
            `library/node:22.23.4-alpine advertises ${nodeVersion}, expected 22.23.4`,
        );
        expect(result.stdout).not.toContain('proof ok');
    },
);

it.for(['1.4.4', '1.3.13'])(
    'checks versions from Podman including compiled Bun %s',
    async (compiled, ctx) => {
        const result = await proof(ctx).run({ compiled });
        const mismatch = compiled !== '1.4.4';
        expect(result.stdout).toContain('container runtime: podman');
        expect(result.stdout).toContain('ran docker.io/library/node:22.23.4-alpine -> v22.23.4');
        expect(result.stdout).toContain('ran docker.io/oven/bun:1.4.4-alpine -> 1.4.4');
        expect(result.stdout).toContain(
            `compile docker.io/oven/bun:1.4.4-alpine embeds ${compiled}`,
        );
        expect(result.runtimeCalls).toHaveLength(5);
        expect(result.status, result.stderr).toBe(mismatch ? 1 : 0);
        if (mismatch) {
            expect(result.stderr).toContain('compiled binary embedded 1.3.13, expected 1.4.4');
            expect(result.stdout).not.toContain('proof ok');
        } else {
            expect(result.stdout).toMatch(/\nproof ok$/);
        }
    },
);

it('fails with actionable diagnostics when the selected runtime cannot run an image or compile', async (ctx) => {
    const result = await proof(ctx).run({ compiled: '1.4.4', runtimeFails: true });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
        'docker.io/library/node:22.23.4-alpine reported image unavailable, expected v22.23.4',
    );
    expect(result.stderr).toContain(
        'docker.io/oven/bun:1.4.4-alpine compiled binary embedded compiler unavailable, expected 1.4.4',
    );
    expect(result.stdout).not.toContain('proof ok');
});

it.for([
    {
        part: '/token',
        response: () => new Response(null, { status: 401 }),
        error: /token for oven\/bun failed: 401/,
    },
    { part: '/token', response: () => Response.json({}), error: /token for oven\/bun was empty/ },
    {
        part: '/manifests/',
        response: () => new Response(null, { status: 404 }),
        error: /manifest oven\/bun:1.4.4-alpine failed: 404/,
    },
    {
        part: '/manifests/',
        response: () =>
            Response.json({ manifests: [{ platform: { os: 'linux', architecture: 'arm64' } }] }),
        error: /linux\/amd64 manifest not found/,
    },
    {
        part: '/manifests/',
        response: () => Response.json({}),
        error: /linux\/amd64 manifest not found/,
    },
    {
        part: '/blobs/',
        response: () => new Response(null, { status: 503 }),
        error: /blob sha256:current failed: 503/,
    },
])(
    'cannot prove a pin with a bad registry reply: $error',
    async ({ part, response, error }, ctx) => {
        await expect(
            proof(ctx).run({
                registryFault: (url) => (url.pathname.includes(part) ? response() : undefined),
            }),
        ).rejects.toThrow(error);
    },
);

it.for([
    { name: 'no image config', blob: {}, image: 'oven/bun' },
    { name: 'no Bun labels', blob: { config: {} }, image: 'oven/bun' },
    {
        name: 'revision but no Bun version',
        blob: { config: { Labels: { 'org.opencontainers.image.revision': 'revision-only' } } },
        image: 'oven/bun',
    },
    { name: 'no Node environment', blob: { config: {} }, image: 'library/node' },
])('reports missing version evidence when the registry has $name', async ({ blob, image }, ctx) => {
    const tag = image === 'oven/bun' ? '1.4.4-alpine' : '22.23.4-alpine';
    const result = await proof(ctx).run({
        registryFault: (url) =>
            url.pathname === `/v2/${image}/blobs/sha256:current` ? Response.json(blob) : undefined,
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`MISMATCH ${image}:${tag} image=(none)`);
    expect(result.stderr).toContain(
        `${image}:${tag} advertises null, expected ${tag.replace('-alpine', '')}`,
    );
    expect(result.stdout).not.toContain('proof ok');
});
