import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('node strip types', () => {
    it('loads the server packages without a bundler', () => {
        const output = execFileSync(
            process.execPath,
            [
                '--experimental-strip-types',
                '--input-type=module',
                '-e',
                [
                    "await import('@vkara/redis');",
                    "await import('@vkara/room');",
                    "await import('@vkara/validators');",
                    "await import('@vkara/youtube');",
                    "await import('./src/actor.ts');",
                    "await import('./src/app.ts');",
                    "console.log('loaded');",
                ].join(' '),
            ],
            { cwd: serverRoot, encoding: 'utf8' },
        );

        expect(output).toContain('loaded');
    });
});
