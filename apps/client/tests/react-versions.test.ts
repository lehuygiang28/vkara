import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const clientRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function version(name: string): string {
    const file = path.join(clientRoot, 'node_modules', name, 'package.json');
    return JSON.parse(readFileSync(file, 'utf8')).version as string;
}

describe('client react', () => {
    it('uses the same version of react and react-dom', () => {
        expect(version('react')).toBe(version('react-dom'));
    });
});
