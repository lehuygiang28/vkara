import { globSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('keeps automated specs under the owning tests directory', () => {
    const files = globSync('**/*.{test,spec}.{js,jsx,mjs,cjs,ts,tsx,mts,cts}', {
        cwd: fileURLToPath(new URL('../../', import.meta.url)),
        exclude: ['**/{node_modules,vendor,generated,dist,build,out,.next,.expo,.turbo,coverage}'],
    });
    const misplaced = files.filter(
        (file) => !/^(?:(?:apps|packages)\/[^/]+\/tests|containers\/tests)\//.test(file),
    );

    expect(misplaced, 'Move these specs to the owning tests/ directory').toEqual([]);
});
