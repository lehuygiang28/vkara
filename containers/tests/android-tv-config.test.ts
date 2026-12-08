import { createRequire } from 'node:module';
import fs from 'node:fs';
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
        expect(build({ config: {} })).toMatchObject({ version: '0.0.1', android: { versionCode: 1 } });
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
    expect(result.extra).toMatchObject({ vkaraTvUrl: pkg.vkara.defaultTvUrl, allowCleartext: false });
    expect(result.android.package).toBe('app.vkara.tv');
});

it('bakes deployment overrides while retaining unrelated Android settings', () => {
    vi.stubEnv('VKARA_TV_URL', ' http://tv.invalid/room ');
    vi.stubEnv('VKARA_ALLOW_CLEARTEXT', '1');
    vi.stubEnv('EAS_PROJECT_ID', 'local-project');
    const result = configure({ config: { android: { permissions: ['CAMERA'] } } });
    expect(result.android.permissions).toEqual(['CAMERA']);
    expect(result.extra).toMatchObject({ vkaraTvUrl: 'http://tv.invalid/room', allowCleartext: true, eas: { projectId: 'local-project' } });
});

it.each(['file:///tv', "https://tv.invalid/'", 'https://tv.invalid/a\nb', 'https://tv.invalid/a\rb'])('rejects invalid deployment URL %j', url => {
    vi.stubEnv('VKARA_TV_URL', url);
    expect(() => configure({ config: {} })).toThrow(/VKARA_TV_URL/);
});
