import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const clientRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const banned = [
    /from ['"]next\//,
    /@sentry\/nextjs/,
    /NEXT_PUBLIC_/,
    /NEXT_RUNTIME/,
    /^['"]use client['"];?/m,
];

function sourceFiles(dir: string): string[] {
    const found: string[] = [];
    for (const entry of readdirSync(dir)) {
        if (entry === 'node_modules' || entry === 'dist' || entry === 'tests') continue;
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) {
            found.push(...sourceFiles(full));
            continue;
        }
        if (/\.(ts|tsx|mjs|json)$/.test(entry)) found.push(full);
    }
    return found;
}

describe('vite client surface', () => {
    it('does not import Next, Sentry-for-Next, or a Next client directive', () => {
        const hits: string[] = [];
        for (const file of sourceFiles(clientRoot)) {
            const text = readFileSync(file, 'utf8');
            for (const pattern of banned) {
                if (pattern.test(text)) {
                    hits.push(`${path.relative(clientRoot, file)} ${pattern}`);
                }
            }
        }
        expect(hits).toEqual([]);
    });
});
