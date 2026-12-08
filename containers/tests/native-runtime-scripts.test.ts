import {
    copyFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, vi, type TestContext } from 'vitest';
import { runCli } from './helpers/cli';

const android = new URL('../../apps/android-tv/', import.meta.url);
const webRequire = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const sharp: typeof import('../../apps/web/node_modules/sharp') = webRequire('sharp');
const bakedUrl = 'https://tv.invalid/default';

function androidProject({ onTestFinished }: TestContext) {
    const root = mkdtempSync(join(tmpdir(), 'vkara-native-runtime-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const app = join(root, 'apps/android-tv');
    mkdirSync(app, { recursive: true });
    const packageJson = join(app, 'package.json');
    const writePackage = (defaultTvUrl: string | undefined) =>
        writeFileSync(packageJson, JSON.stringify({ version: '1.2.3', vkara: { defaultTvUrl } }));
    writePackage(bakedUrl);
    for (const file of ['app.config.js', 'App.tsx', 'eas.json']) {
        copyFileSync(new URL(file, android), join(app, file));
    }
    vi.stubEnv('TMPDIR', root);
    vi.stubEnv('VKARA_TV_URL', undefined);
    vi.stubEnv('VKARA_ALLOW_CLEARTEXT', undefined);

    function run(script: string, load: () => Promise<unknown>) {
        return runCli(new URL(`scripts/${script}`, android), join(app, 'scripts', script), load);
    }

    return {
        root,
        app,
        writePackage,
        checkBake: () =>
            run('check-bake.mjs', () => import('../../apps/android-tv/scripts/check-bake.mjs')),
        syncAssets: () =>
            run('sync-assets.mjs', () => import('../../apps/android-tv/scripts/sync-assets.mjs')),
        async buildEas(profile?: string) {
            const previous = process.argv;
            process.argv = profile
                ? [process.execPath, 'build-eas.mjs', profile]
                : [process.execPath, 'build-eas.mjs'];
            try {
                return await run(
                    'build-eas.mjs',
                    () => import('../../apps/android-tv/scripts/build-eas.mjs'),
                );
            } finally {
                process.argv = previous;
            }
        },
    };
}

afterEach(() => {
    vi.unstubAllEnvs();
});

it.for([
    {
        name: 'package default',
        defaultUrl: 'file:///not-web',
        override: undefined,
        error: 'package.json vkara.defaultTvUrl must start',
    },
    {
        name: 'missing package default even with an override',
        defaultUrl: undefined,
        override: bakedUrl,
        error: 'package.json vkara.defaultTvUrl must start',
    },
    {
        name: 'environment override',
        defaultUrl: bakedUrl,
        override: 'file:///not-web',
        error: 'VKARA_TV_URL must start',
    },
    {
        name: 'HTTP without explicit opt-in',
        defaultUrl: bakedUrl,
        override: 'http://tv.invalid/',
        error: 'requires VKARA_ALLOW_CLEARTEXT=1',
    },
    {
        name: 'Expo configuration error',
        defaultUrl: bakedUrl,
        override: "https://tv.invalid/'",
        error: 'app.config.js evaluation failed',
    },
])('fails the bake check for an invalid $name', async ({ defaultUrl, override, error }, ctx) => {
    const project = androidProject(ctx);
    project.writePackage(defaultUrl);
    vi.stubEnv('VKARA_TV_URL', override);
    const result = await project.checkBake();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(error);
    expect(result.stdout).toBe('');
});

it.for([
    { config: { android: { package: 'app.vkara.tv' } }, error: 'baked vkaraTvUrl mismatch' },
    { config: { extra: { vkaraTvUrl: bakedUrl } }, error: 'android.package must be app.vkara.tv' },
    {
        config: {
            extra: { vkaraTvUrl: bakedUrl, allowCleartext: true },
            android: { package: 'app.vkara.tv' },
        },
        error: 'allowCleartext mismatch',
    },
])('rejects a divergent Expo configuration: $error', async ({ config, error }, ctx) => {
    const project = androidProject(ctx);
    writeFileSync(
        join(project.app, 'app.config.js'),
        `module.exports = () => (${JSON.stringify(config)})`,
    );
    const result = await project.checkBake();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(error);
    expect(result.stdout).toBe('');
});

it('fails the bake when a fixture shell hardcodes the production host', async (ctx) => {
    const project = androidProject(ctx);
    writeFileSync(join(project.app, 'App.tsx'), 'export default "https://vkara.vercel.app/tv";');
    const result = await project.checkBake();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('App.tsx must not hardcode production host');
    expect(result.stdout).toBe('');
});

it('requires both assets and reports the actual Expo bake after they are present', async (ctx) => {
    const project = androidProject(ctx);
    const assets = join(project.app, 'assets');
    mkdirSync(assets);
    const missingBanner = await project.checkBake();
    expect(missingBanner.status).toBe(1);
    expect(missingBanner.stderr).toContain('missing assets/tv-banner.png');
    writeFileSync(join(assets, 'tv-banner.png'), 'banner');
    const missingIcon = await project.checkBake();
    expect(missingIcon.status).toBe(1);
    expect(missingIcon.stderr).toContain('missing assets/icon.png');
    writeFileSync(join(assets, 'icon.png'), 'icon');

    const defaults = await project.checkBake();
    expect(defaults.status, defaults.stderr).toBe(0);
    expect(JSON.parse(defaults.stdout)).toMatchObject({
        vkaraTvUrl: bakedUrl,
        allowCleartext: false,
        source: 'vkara.defaultTvUrl',
    });

    vi.stubEnv('VKARA_TV_URL', ' http://tv.invalid/lan ');
    vi.stubEnv('VKARA_ALLOW_CLEARTEXT', '1');
    const ready = await project.checkBake();
    expect(ready.status, ready.stderr).toBe(0);
    expect(JSON.parse(ready.stdout)).toEqual({
        ok: true,
        version: '1.2.3',
        applicationId: 'app.vkara.tv',
        vkaraTvUrl: 'http://tv.invalid/lan',
        allowCleartext: true,
        source: 'VKARA_TV_URL',
    });
});

it('reports a thrown string from an Expo config as a bake diagnostic', async (ctx) => {
    const project = androidProject(ctx);
    writeFileSync(join(project.app, 'app.config.js'), `throw 'deployment config unavailable';`);
    const result = await project.checkBake();
    expect(result).toEqual({
        status: 1,
        stdout: '',
        stderr: expect.stringContaining(
            'app.config.js evaluation failed: deployment config unavailable',
        ),
    });
});

it('launches the default EAS profile with no URL overrides and restores the exact original config', async (ctx) => {
    const project = androidProject(ctx);
    const bin = join(project.root, 'bin');
    const config = join(project.app, 'eas.json');
    const original = '{ "build": { "production": { "android": { "buildType": "apk" } } } }\n';
    writeFileSync(config, original);
    mkdirSync(bin);
    vi.stubEnv('PATH', bin);
    writeFileSync(
        join(bin, 'bunx'),
        `#!/bin/sh
printf '%s\\n' "$@" > args
printf '%s' "$EXPO_TV" > expo-tv
while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < eas.json > seen.json
`,
        { mode: 0o755 },
    );

    const result = await project.buildEas();
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(join(project.app, 'args'), 'utf8').trim().split('\n')).toEqual([
        'eas-cli',
        'build',
        '--platform',
        'android',
        '--profile',
        'production',
        '--non-interactive',
        '--wait',
    ]);
    expect(readFileSync(join(project.app, 'expo-tv'), 'utf8')).toBe('1');
    expect(JSON.parse(readFileSync(join(project.app, 'seen.json'), 'utf8'))).toEqual({
        build: { production: { android: { buildType: 'apk' }, env: { EXPO_TV: '1' } } },
    });
    expect(readFileSync(config, 'utf8')).toBe(original);
});

it('refuses unknown EAS profiles before staging and restores the config even when bunx is unavailable', async (ctx) => {
    const project = androidProject(ctx);
    vi.stubEnv('PATH', join(project.root, 'no-executables'));
    const config = join(project.app, 'eas.json');
    const original = readFileSync(config, 'utf8');

    const rejected = await project.buildEas('missing-profile');
    expect(rejected.status).toBe(1);
    expect(rejected.stderr).toContain('unknown EAS profile "missing-profile"');
    expect(rejected.stdout).toBe('');
    expect(readFileSync(config, 'utf8')).toBe(original);

    vi.stubEnv('VKARA_TV_URL', 'http://tv.invalid/lan');
    vi.stubEnv('VKARA_ALLOW_CLEARTEXT', '1');
    const result = await project.buildEas('preview');
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(
        'Running: bunx eas-cli build --platform android --profile preview',
    );
    expect(readFileSync(config, 'utf8')).toBe(original);
});

it.for(['web banner', 'root Sharp', 'web Sharp'])(
    'syncs the Android artwork using %s',
    async (source, ctx) => {
        const project = androidProject(ctx);
        const icons = join(project.root, 'apps/web/public/icons');
        mkdirSync(icons, { recursive: true });
        const icon = await sharp({
            create: { width: 512, height: 512, channels: 3, background: '#ed2255' },
        })
            .png()
            .toBuffer();
        writeFileSync(join(icons, 'icon-512.png'), icon);
        const banner = await sharp({
            create: { width: 320, height: 180, channels: 3, background: '#2050ed' },
        })
            .png()
            .toBuffer();
        if (source === 'web banner') {
            writeFileSync(join(icons, 'tv-banner-320x180.png'), banner);
        } else {
            const link = join(
                project.root,
                source === 'root Sharp' ? '' : 'apps/web',
                'node_modules/sharp',
            );
            mkdirSync(dirname(link), { recursive: true });
            symlinkSync(dirname(webRequire.resolve('sharp/package.json')), link, 'dir');
        }

        const result = await project.syncAssets();
        expect(result.status, result.stderr).toBe(0);
        const output = join(project.app, 'assets');
        expect(readFileSync(join(output, 'icon.png'))).toEqual(icon);
        const synced = readFileSync(join(output, 'tv-banner.png'));
        if (source === 'web banner') {
            expect(synced).toEqual(banner);
            return;
        }
        const { data, info } = await sharp(synced)
            .removeAlpha()
            .raw()
            .toBuffer({ resolveWithObject: true });
        expect(info).toMatchObject({ width: 320, height: 180, channels: 3 });
        const pixel = (x: number, y: number) => [
            ...data.subarray((y * 320 + x) * 3, (y * 320 + x) * 3 + 3),
        ];
        expect([pixel(95, 25), pixel(224, 154)]).toEqual([
            [237, 34, 85],
            [237, 34, 85],
        ]);
        expect([pixel(94, 25), pixel(225, 154), pixel(95, 24), pixel(224, 155)]).toEqual(
            Array.from({ length: 4 }, () => [2, 6, 23]),
        );
    },
);

it('does not produce substitute artwork when the source icon is missing', async (ctx) => {
    const project = androidProject(ctx);
    await expect(project.syncAssets()).rejects.toMatchObject({ code: 'ENOENT' });
    expect(existsSync(join(project.app, 'assets/icon.png'))).toBe(false);
    expect(existsSync(join(project.app, 'assets/tv-banner.png'))).toBe(false);
});
