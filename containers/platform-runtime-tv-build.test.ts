import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { expect, it, vi, type TestContext } from 'vitest';
import { runCli } from './platform-runtime-support/tests/cli';

const web = new URL('../apps/web/', import.meta.url);

function fixture({ onTestFinished }: TestContext) {
    const root = mkdtempSync(join(tmpdir(), 'vkara-tv-build-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));

    const chunks = join(root, '.next/static/chunks');
    const source = join(root, 'src/app');
    return {
        prepare() {
            mkdirSync(chunks, { recursive: true });
            mkdirSync(source, { recursive: true });
            writeFileSync(
                join(source, 'tv-tokens.css'),
                '.tile{width:32px;width:clamp(32px,4vw,64px);}',
            );
            writeFileSync(
                join(source, 'tv-root-scale.css'),
                '.tv{height:120px;height:min(120px,50vh);}',
            );
        },
        chunks,
        source,
        async run(script: 'tv-downlevel' | 'tv-verify', env: NodeJS.ProcessEnv = {}) {
            vi.stubEnv('TV_DOWNLEVEL', env.TV_DOWNLEVEL);
            vi.stubEnv('TV_CHROME_TARGET', env.TV_CHROME_TARGET);
            const file = `scripts/${script}.mjs`;
            try {
                return await runCli(new URL(file, web), join(root, file), () =>
                    script === 'tv-downlevel'
                        ? import('../apps/web/scripts/tv-downlevel.mjs')
                        : import('../apps/web/scripts/tv-verify.mjs'),
                );
            } finally {
                vi.unstubAllEnvs();
            }
        },
    };
}

it('rewrites nested client chunks for old TVs while preserving their behavior', async (ctx) => {
    const build = fixture(ctx);
    build.prepare();
    const js = join(build.chunks, 'vendor.js');
    const css = join(build.chunks, 'styles.css');
    writeFileSync(join(build.chunks, 'already-compact.js'), 'globalThis.ready=!0;\n');
    writeFileSync(join(build.chunks, 'already-compatible.css'), '.tile{inset-block:0;}');
    writeFileSync(js, 'globalThis.result = [globalThis.data?.title ?? "fallback"];');
    writeFileSync(
        css,
        '.tile:is(.dark *){height:100dvh;inset:1px 2px 3px;--tw-ring-inset:inset}' +
            '[hidden]:where(:not([hidden=until-found])){display:none}.tile:focus-visible{color:red}',
    );

    const before = await build.run('tv-verify');
    expect(before.status).toBe(1);
    expect(before.stderr).toMatch(/vendor\.js: Unexpected token/);
    for (const diagnostic of [
        'contains :is(',
        'contains :where(',
        'dvh without vh fallback',
        'contains inset:',
        'contains :focus-visible',
    ]) {
        expect(before.stderr).toContain(diagnostic);
    }

    const rewrite = await build.run('tv-downlevel');
    expect(rewrite.status, rewrite.stderr).toBe(0);
    expect(rewrite.stdout).toContain('target=chrome76');
    const transformed = readFileSync(js, 'utf8');
    for (const data of [undefined, { title: 'TV' }]) {
        const browser = { data, result: undefined };
        runInNewContext(transformed, browser);
        expect(browser.result).toEqual([data?.title ?? 'fallback']);
    }
    expect(readFileSync(css, 'utf8')).toBe(
        '.dark .tile{height:100vh;height:100dvh;top:1px;right:2px;bottom:3px;left:2px;--tw-ring-inset:inset}' +
            '[hidden]:not([hidden=until-found]){display:none}.tile:focus{color:red}',
    );
    const after = await build.run('tv-verify');
    expect(after.status, after.stderr).toBe(0);
    expect(after.stdout).toContain('2 JS chunks parse at ES2019, 2 CSS files clean');
    expect(rewrite.stdout).toContain('rewrote 1/2 JS chunks');
    expect(rewrite.stdout).toContain('1/2 CSS files');
});

it('leaves unsupported complex selectors and invalid inset values for verification to reject', async (ctx) => {
    const build = fixture(ctx);
    build.prepare();
    const css = join(build.chunks, 'selectors.css');
    const source = '.tile:where(.one,.two){inset:1px 2px 3px 4px 5px;}';
    writeFileSync(css, source);
    const rewrite = await build.run('tv-downlevel', { TV_CHROME_TARGET: 'chrome80' });
    expect(rewrite.status, rewrite.stderr).toBe(0);
    expect(rewrite.stdout).toContain('target=chrome80');
    expect(readFileSync(css, 'utf8')).toBe(source);
    const verified = await build.run('tv-verify');
    expect(verified.status).toBe(1);
    expect(verified.stderr).toContain('selectors.css: contains :where(');
    expect(verified.stderr).toContain('selectors.css: contains inset:');
});

it('reports missing build output and only skips downleveling when explicitly disabled', async (ctx) => {
    const build = fixture(ctx);
    for (const script of ['tv-downlevel', 'tv-verify'] as const) {
        const missing = await build.run(script);
        expect(missing.status).toBe(1);
        expect(missing.stderr).toContain('not found');
    }
    const skipped = await build.run('tv-downlevel', { TV_DOWNLEVEL: '0' });
    expect(skipped.status).toBe(0);
    expect(skipped.stdout).toContain('skipped');
});

it('fails on a malformed chunk and identifies missing or ungated TV layout CSS', async (ctx) => {
    const build = fixture(ctx);
    build.prepare();
    writeFileSync(join(build.chunks, 'broken.js'), 'const =');
    writeFileSync(
        join(build.source, 'tv-tokens.css'),
        '.safe{width:32px;}.tile{width:clamp(1px,2vw,3px);width:max(1px,2vw);}',
    );
    rmSync(join(build.source, 'tv-root-scale.css'));

    const rewrite = await build.run('tv-downlevel');
    expect(rewrite.status).toBe(1);
    expect(rewrite.stderr).toContain('chunks/broken.js: Transform failed');
    const verified = await build.run('tv-verify');
    expect(verified.status).toBe(1);
    expect(verified.stderr).toContain('missing TV CSS source: src/app/tv-root-scale.css');
    expect(verified.stderr).toContain('src/app/tv-tokens.css: ungated width: clamp(1px,2vw,3px)');
    expect(verified.stderr).toContain('src/app/tv-tokens.css: ungated width: max(1px,2vw)');
});
