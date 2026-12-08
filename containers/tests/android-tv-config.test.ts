import { createRequire } from 'node:module';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';

const load = createRequire(import.meta.url);
const configure = load('../../apps/android-tv/app.config.js');
const pkg = load('../../apps/android-tv/package.json');

afterEach(() => vi.unstubAllEnvs());

it('requires a URL when package defaults are absent and supplies a fallback release version', () => {
    const entry = load.resolve('../../apps/android-tv/app.config.js');
    delete load.cache[entry];
    const manifest = vi.spyOn(fs, 'readFileSync');
    try {
        const build = load(entry);
        manifest.mockReturnValue('{}');
        vi.stubEnv('VKARA_TV_URL', undefined);
        expect(() => build({ config: {} })).toThrow(/http/);
        vi.stubEnv('VKARA_TV_URL', 'https://tv.invalid');
        expect(build({ config: {} })).toMatchObject({
            version: '0.0.1',
            android: { versionCode: 1 },
        });
        manifest.mockReturnValue('{"version":"2"}');
        expect(build({ config: {} }).android.versionCode).toBe(2_000_000);
    } finally {
        manifest.mockRestore();
        delete load.cache[entry];
    }
});

it('uses the packaged TV URL and disables cleartext unless explicitly enabled', () => {
    vi.stubEnv('VKARA_TV_URL', '  ');
    vi.stubEnv('VKARA_ALLOW_CLEARTEXT', 'true');
    const result = configure({ config: {} });
    expect(result.extra).toMatchObject({
        vkaraTvUrl: pkg.vkara.defaultTvUrl,
        allowCleartext: false,
    });
    expect(result.android.package).toBe('app.vkara.tv');
});

it('bakes deployment overrides while retaining unrelated Android settings', () => {
    vi.stubEnv('VKARA_TV_URL', ' http://tv.invalid/room ');
    vi.stubEnv('VKARA_ALLOW_CLEARTEXT', '1');
    vi.stubEnv('EAS_PROJECT_ID', 'local-project');
    const result = configure({ config: { android: { permissions: ['CAMERA'] } } });
    expect(result.android.permissions).toEqual(['CAMERA']);
    expect(result.extra).toMatchObject({
        vkaraTvUrl: 'http://tv.invalid/room',
        allowCleartext: true,
        eas: { projectId: 'local-project' },
    });
});

it.each([
    'file:///tv',
    "https://tv.invalid/'",
    'https://tv.invalid/a\nb',
    'https://tv.invalid/a\rb',
])('rejects invalid deployment URL %j', (url) => {
    vi.stubEnv('VKARA_TV_URL', url);
    expect(() => configure({ config: {} })).toThrow(/VKARA_TV_URL/);
});

it.each([
    [undefined, 'true', 'false'],
    ['true', 'true', 'false'],
    ['0', undefined, 'false'],
    ['1', 'false', 'true'],
])(
    'writes Android manifest cleartext for environment value %j',
    async (flag, existing, expected) => {
        vi.stubEnv('VKARA_ALLOW_CLEARTEXT', flag);
        const plugin = load('../../apps/android-tv/plugins/withCleartext.js');
        const config = plugin({ name: 'VKara', slug: 'vkara-tv' });
        const attributes = {
            'android:name': '.MainApplication',
            'android:label': 'VKara',
            ...(existing === undefined ? {} : { 'android:usesCleartextTraffic': existing }),
        };
        const modResults = { manifest: { application: [{ $: attributes }] } };
        const result = await config.mods.android.manifest({
            ...config,
            modResults,
            modRequest: {},
        });
        expect(result.modResults.manifest.application[0].$).toEqual({
            'android:name': '.MainApplication',
            'android:label': 'VKara',
            'android:usesCleartextTraffic': expected,
        });
    },
);

it('loads Expo Metro defaults from the Android TV project, not the workspace root', () => {
    const metro = load('../../apps/android-tv/metro.config.js');
    expect(metro.projectRoot).toBe(
        fileURLToPath(new URL('../../apps/android-tv', import.meta.url)),
    );
    expect(metro.resolver.platforms).toEqual(expect.arrayContaining(['android', 'tvos']));
    expect(metro.resolver.assetExts).toContain('png');
});
