import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, type TestContext } from 'vitest';
import { runCli } from './platform-runtime-support/tests/cli';

const entry = new URL('../apps/web/scripts/generate-pwa-icons.mjs', import.meta.url);
const sharp: typeof import('../apps/web/node_modules/sharp') = createRequire(entry)('sharp');

function assets({ onTestFinished }: TestContext) {
    const root = mkdtempSync(join(tmpdir(), 'vkara-pwa-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const web = join(root, 'apps/web');
    const brand = join(web, 'brand');
    const icons = join(web, 'public/icons');
    for (const dir of [brand, join(root, 'apps/tizen/src'), join(root, 'apps/android-tv/assets')]) {
        mkdirSync(dir, { recursive: true });
    }
    return {
        root,
        web,
        brand,
        icons,
        async sheet(rectangles: string) {
            await sharp(
                Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="210" height="100">
                <rect width="210" height="100" fill="#05030a"/>${rectangles}</svg>`),
            )
                .png()
                .toFile(join(brand, 'sheet-source.png'));
        },
        run: () =>
            runCli(
                entry,
                join(web, 'scripts/generate-pwa-icons.mjs'),
                () => import('../apps/web/scripts/generate-pwa-icons.mjs'),
            ),
    };
}

it.for([true, false])(
    'generates and syncs platform assets with a tagline: %s',
    async (tagline, ctx) => {
        const fixture = assets(ctx);
        await fixture.sheet(
            '<rect x="8" y="10" width="40" height="40" fill="red"/>' +
                '<rect x="116" y="15" width="80" height="20" fill="lime"/>' +
                (tagline ? '<rect x="128" y="70" width="56" height="12" fill="white"/>' : ''),
        );
        await sharp(
            Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40">
        <rect x="10" y="5" width="100" height="30" fill="lime"/></svg>`),
        )
            .png()
            .toFile(join(fixture.brand, 'lockup-source.png'));
        const result = await fixture.run();
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toContain('Synced Tizen icon + Android TV icon/banner');

        for (const [file, width, height] of [
            ['brand/mark.png', 40, 40],
            ['brand/wordmark.png', 80, 20],
            ['brand/lockup.png', 100, 30],
            ['public/icons/icon-512.png', 512, 512],
            ['public/icons/icon-192.png', 192, 192],
            ['public/icons/apple-touch-icon.png', 180, 180],
            ['public/icons/maskable-icon-512.png', 512, 512],
            ['public/icons/icon-32.png', 32, 32],
            ['public/icons/tv-banner-320x180.png', 320, 180],
            ['public/og-image.png', 1200, 630],
        ] as const) {
            expect(await sharp(join(fixture.web, file)).metadata(), file).toMatchObject({
                format: 'png',
                width,
                height,
            });
        }

        const icon = readFileSync(join(fixture.icons, 'icon-512.png'));
        expect(readFileSync(join(fixture.root, 'apps/tizen/src/icon.png'))).toEqual(icon);
        expect(readFileSync(join(fixture.root, 'apps/android-tv/assets/icon.png'))).toEqual(icon);
        expect(readFileSync(join(fixture.root, 'apps/android-tv/assets/tv-banner.png'))).toEqual(
            readFileSync(join(fixture.icons, 'tv-banner-320x180.png')),
        );
        const svg = readFileSync(join(fixture.icons, 'vkara-icon.svg'), 'utf8');
        const embedded = svg.match(/data:image\/png;base64,([^"\s]+)/)?.[1];
        expect(await sharp(Buffer.from(embedded ?? '', 'base64')).metadata()).toMatchObject({
            width: 256,
            height: 256,
        });

        const favicon = readFileSync(join(fixture.web, 'public/favicon.ico'));
        expect([...favicon.subarray(0, 6)]).toEqual([0, 0, 1, 0, 3, 0]);
        let offset = 54;
        for (const [index, size] of [16, 32, 48].entries()) {
            const directory = 6 + index * 16;
            expect([...favicon.subarray(directory, directory + 2)]).toEqual([size, size]);
            expect(favicon.readUInt32LE(directory + 12)).toBe(offset);
            const end = offset + favicon.readUInt32LE(directory + 8);
            expect(await sharp(favicon.subarray(offset, end)).metadata()).toMatchObject({
                width: size,
                height: size,
            });
            offset = end;
        }
        expect(offset).toBe(favicon.length);
    },
);

it.for([
    { sheet: '', error: /no bright pixels in region/ },
    {
        sheet: '<rect x="8" y="10" width="40" height="40" fill="white"/>',
        error: /could not split sheet/,
    },
])('rejects unsuitable source art: $error', async ({ sheet, error }, ctx) => {
    const fixture = assets(ctx);
    await fixture.sheet(sheet);
    await expect(fixture.run()).rejects.toThrow(error);
    expect(existsSync(join(fixture.web, 'public'))).toBe(false);
});
