import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Regression guard for https://github.com/lehuygiang28/vkara/issues/12 —
 * the browser helper must not fall back to the server-only VKARA_EXPERIMENTS flag.
 */
describe('browser experiment flag', () => {
    it('isExperimentsEnabledOnWeb does not fall back to VKARA_EXPERIMENTS', () => {
        const source = readFileSync(
            path.join(repoRoot, 'packages/env/src/experiments.ts'),
            'utf8',
        );
        expect(source).not.toMatch(/return\s+isExperimentsEnabled\s*\(\s*env\s*\)/);
    });
});
