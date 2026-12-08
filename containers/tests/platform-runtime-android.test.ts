import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, type TestContext } from 'vitest';

const android = new URL('../../apps/android-tv/', import.meta.url);

function androidProject({ onTestFinished }: TestContext) {
    const root = mkdtempSync(join(tmpdir(), 'vkara-android-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    for (const file of [
        'app.config.js',
        'eas.json',
        'App.tsx',
        'scripts/check-bake.mjs',
        'scripts/build-eas.mjs',
        'scripts/package-release.sh',
    ]) {
        mkdirSync(dirname(join(root, file)), { recursive: true });
        copyFileSync(new URL(file, android), join(root, file));
    }
    mkdirSync(join(root, 'assets'));
    writeFileSync(join(root, 'assets/icon.png'), 'fixture icon');
    writeFileSync(join(root, 'assets/tv-banner.png'), 'fixture banner');
    writeFileSync(
        join(root, 'package.json'),
        JSON.stringify({
            version: '2.7.13-preview',
            vkara: { defaultTvUrl: 'https://tv.invalid/default' },
        }),
    );

    function run(command: string, args: string[], env: NodeJS.ProcessEnv = {}) {
        const result = spawnSync(command, args, {
            cwd: root,
            env,
            encoding: 'utf8',
            timeout: 10_000,
        });
        if (result.error) throw result.error;
        return result;
    }
    return {
        root,
        run,
        checkBake: (env?: NodeJS.ProcessEnv) =>
            run(process.execPath, ['scripts/check-bake.mjs'], env),
    };
}

it('evaluates Expo config and checks both default and deliberately enabled HTTP handoffs', (ctx) => {
    const project = androidProject(ctx);
    const fallback = project.checkBake({ VKARA_TV_URL: '  ' });
    expect(fallback.status, fallback.stderr).toBe(0);
    expect(JSON.parse(fallback.stdout)).toEqual({
        ok: true,
        version: '2.7.13-preview',
        applicationId: 'app.vkara.tv',
        vkaraTvUrl: 'https://tv.invalid/default',
        allowCleartext: false,
        source: 'vkara.defaultTvUrl',
    });

    const VKARA_TV_URL = ' http://tv.invalid/room ';
    const denied = project.checkBake({ VKARA_TV_URL, VKARA_ALLOW_CLEARTEXT: 'true' });
    expect(denied.status).toBe(1);
    expect(denied.stderr).toContain('http:// handoff URL requires VKARA_ALLOW_CLEARTEXT=1');

    const env = { VKARA_TV_URL, VKARA_ALLOW_CLEARTEXT: '1' };
    const enabled = project.checkBake(env);
    expect(enabled.status, enabled.stderr).toBe(0);
    expect(JSON.parse(enabled.stdout)).toMatchObject({
        vkaraTvUrl: 'http://tv.invalid/room',
        allowCleartext: true,
        source: 'VKARA_TV_URL',
    });
    const configure = project.run(
        process.execPath,
        ['-p', 'JSON.stringify(require("./app.config.js")({ config: {} }))'],
        env,
    );
    expect(configure.status, configure.stderr).toBe(0);
    expect(JSON.parse(configure.stdout)).toMatchObject({
        android: { versionCode: 2_007_013 },
        plugins: [
            [
                '@react-native-tvos/config-tv',
                { isTV: true, androidTVBanner: './assets/tv-banner.png' },
            ],
            './plugins/withCleartext.js',
        ],
    });
});

it('rejects an invalid baked URL and detects missing Android artwork', (ctx) => {
    const project = androidProject(ctx);
    const invalid = project.checkBake({ VKARA_TV_URL: "https://tv.invalid/'" });
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).toContain(
        'app.config.js evaluation failed: VKARA_TV_URL contains invalid characters',
    );

    rmSync(join(project.root, 'assets/tv-banner.png'));
    const missing = project.checkBake();
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('missing assets/tv-banner.png');
});

it('passes deployment inputs to the selected EAS profile and restores the fixture after failure', (ctx) => {
    const project = androidProject(ctx);
    const eas = join(project.root, 'eas.json');
    const original = readFileSync(eas, 'utf8');
    const bin = join(project.root, 'bin');
    mkdirSync(bin);
    // Nothing outside this fixture can resolve as bunx.
    writeFileSync(
        join(bin, 'bunx'),
        `#!/bin/sh
printf '%s\\n' "$@" > captured-args
printf '%s' "$EXPO_TV" > captured-expo-tv
while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < eas.json > captured-eas.json
exit 37
`,
        { mode: 0o755 },
    );
    const result = project.run(process.execPath, ['scripts/build-eas.mjs', 'preview'], {
        PATH: bin,
        TMPDIR: project.root,
        VKARA_TV_URL: 'http://tv.invalid/lan',
        VKARA_ALLOW_CLEARTEXT: '1',
    });
    expect(result.status, result.stderr).toBe(37);
    expect(readFileSync(join(project.root, 'captured-args'), 'utf8').trim().split('\n')).toEqual([
        'eas-cli',
        'build',
        '--platform',
        'android',
        '--profile',
        'preview',
        '--non-interactive',
        '--wait',
    ]);
    expect(readFileSync(join(project.root, 'captured-expo-tv'), 'utf8')).toBe('1');
    const expected = JSON.parse(original);
    Object.assign(expected.build.preview.env, {
        EXPO_TV: '1',
        VKARA_TV_URL: 'http://tv.invalid/lan',
        VKARA_ALLOW_CLEARTEXT: '1',
    });
    expect(JSON.parse(readFileSync(join(project.root, 'captured-eas.json'), 'utf8'))).toEqual(
        expected,
    );
    expect(readFileSync(eas, 'utf8')).toBe(original);
});

it('packages fixture APK bytes with the release name and matching SHA-256', (ctx) => {
    const project = androidProject(ctx);
    const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin` };
    const missing = project.run('bash', ['scripts/package-release.sh'], env);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('usage: package-release.sh <path-to.apk>');

    const apk = Buffer.from([0x50, 0x4b, 0, 255, 0x42]);
    const input = join(project.root, 'fixture build.apk');
    writeFileSync(input, apk);
    const result = project.run('bash', ['scripts/package-release.sh', input], env);
    expect(result.status, result.stderr).toBe(0);
    const output = join(project.root, 'dist/vKara-tv-2.7.13-preview.apk');
    expect(readFileSync(output)).toEqual(apk);
    expect(readFileSync(`${output}.sha256`, 'utf8')).toBe(
        `${createHash('sha256').update(apk).digest('hex')}\n`,
    );
});
