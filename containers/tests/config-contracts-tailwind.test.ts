import { createRequire } from 'node:module';

import { beforeAll, describe, expect, it } from 'vitest';

import config from '../../apps/web/tailwind.config';

const requireFromWeb = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const postcss = requireFromWeb('postcss');
const tailwindcss = requireFromWeb('tailwindcss');

const colorTokens = [
    'background',
    'foreground',
    'card',
    'card-foreground',
    'popover',
    'popover-foreground',
    'primary',
    'primary-foreground',
    'secondary',
    'secondary-foreground',
    'muted',
    'muted-foreground',
    'accent',
    'accent-foreground',
    'destructive',
    'destructive-foreground',
    'border',
    'input',
    'ring',
    'chart-1',
    'chart-2',
    'chart-3',
    'chart-4',
    'chart-5',
];

describe('web Tailwind CSS config contracts', () => {
    let css: string;

    beforeAll(async () => {
        const classes = [
            ...colorTokens.map((token) => `bg-${token}`),
            'rounded-lg rounded-md rounded-sm',
            'dark:bg-background short-viewport:pb-1.5 tv-wide-short:flex',
            'animate-caret-blink animate-in fade-in-0 slide-in-from-bottom-2',
        ].join(' ');
        const result = await postcss([
            tailwindcss({ ...config, content: [{ raw: `<div class="${classes}"></div>` }] }),
        ]).process('@tailwind utilities;', { from: undefined });
        css = result.css;
    });

    it.each(colorTokens)('generates a CSS-variable-backed %s color', (token) => {
        expect(css).toContain(`.bg-${token} {\n    background-color: hsl(var(--${token}))`);
    });

    it('derives rounded corners from the shared radius', () => {
        expect(css).toMatch(/\.rounded-lg\s*\{\s*border-radius:\s*var\(--radius\)/);
        expect(css).toMatch(/\.rounded-md\s*\{\s*border-radius:\s*calc\(var\(--radius\) - 2px\)/);
        expect(css).toMatch(/\.rounded-sm\s*\{\s*border-radius:\s*calc\(var\(--radius\) - 4px\)/);
    });

    it('activates dark utilities under a class rather than the OS preference', () => {
        expect(css).toMatch(
            /\.dark\\:bg-background:is\(\.dark \*\)\s*\{\s*background-color:\s*hsl\(var\(--background\)\)/,
        );
        expect(css).not.toContain('prefers-color-scheme');
    });

    it('scopes compact layouts to the required viewport dimensions', () => {
        expect(css).toMatch(
            /@media \(max-height: 680px\)\s*\{\s*\.short-viewport\\:pb-1\\\.5\s*\{\s*padding-bottom:\s*0\.375rem/,
        );
        expect(css).toMatch(
            /@media \(min-width: 960px\) and \(max-height: 720px\)\s*\{\s*\.tv-wide-short\\:flex\s*\{\s*display:\s*flex/,
        );
    });

    it('generates the blinking caret animation and its visible and hidden phases', () => {
        expect(css).toMatch(
            /\.animate-caret-blink\s*\{\s*animation:\s*caret-blink 1\.25s ease-out infinite/,
        );
        expect(css).toMatch(
            /@keyframes caret-blink\s*\{\s*0%,\s*70%,\s*100%\s*\{\s*opacity:\s*1;?\s*\}\s*20%,\s*50%\s*\{\s*opacity:\s*0;?\s*\}/,
        );
    });

    it('generates animation plugin utilities used by overlays', () => {
        expect(css).toMatch(/\.animate-in\s*\{\s*animation-name:\s*enter/);
        expect(css).toMatch(/\.fade-in-0\s*\{\s*--tw-enter-opacity:\s*0/);
        expect(css).toMatch(/\.slide-in-from-bottom-2\s*\{\s*--tw-enter-translate-y:\s*0\.5rem/);
    });

    it('generates supported safelisted opacity utilities without literal content classes', () => {
        expect(css).toMatch(/\.opacity-5\s*\{\s*opacity:\s*0\.05/);
        expect(css).toMatch(/\.opacity-45\s*\{\s*opacity:\s*0\.45/);
        expect(css).toMatch(/\.opacity-100\s*\{\s*opacity:\s*1/);
    });
});
