import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const clientRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function sourceFiles(dir: string): string[] {
    const found: string[] = [];
    for (const entry of readdirSync(dir)) {
        if (entry === 'node_modules' || entry === 'dist' || entry === 'tests') continue;
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) {
            found.push(...sourceFiles(full));
            continue;
        }
        if (/\.(ts|tsx)$/.test(entry)) found.push(full);
    }
    return found;
}

describe('v1 speech surface', () => {
    it('does not call a speech route the server does not serve', () => {
        const hits = sourceFiles(path.join(clientRoot, 'src')).filter((file) =>
            readFileSync(file, 'utf8').includes('/api/speech'),
        );
        expect(hits).toEqual([]);
    });
});
