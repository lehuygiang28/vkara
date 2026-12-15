import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const repoLint = new ESLint({ cwd: fileURLToPath(new URL('../../', import.meta.url)) });
const webLint = new ESLint({ cwd: fileURLToPath(new URL('../../apps/web/', import.meta.url)) });

async function diagnostics(eslint: ESLint, filePath: string, source: string) {
    const [result] = await eslint.lintText(source, { filePath });
    return result.messages;
}

describe('ESLint config contracts', () => {
    it.each([
        ['apps/api/src/contract.ts', '@vkara/shared-types', 'Use @vkara/youtube'],
        ['apps/api/src/contract.ts', '@vkara/shared-utils', 'Use @vkara/youtube'],
        ['apps/api/src/contract.ts', '@vkara/shared-infra', 'Use @vkara/redis'],
        ['packages/room/src/contract.ts', '@vkara/shared-other', 'packages were removed'],
        ['apps/web/src/contract.tsx', '@vkara/shared-utils', 'Use @vkara/youtube'],
        [
            'packages/room/src/contract.ts',
            '../../../apps/api/src/room',
            'Packages must not import from apps/',
        ],
    ])('blocks %s importing %s', async (filePath, specifier, guidance) => {
        const messages = await diagnostics(repoLint, filePath, `import '${specifier}';`);
        expect(messages).toContainEqual(
            expect.objectContaining({
                ruleId: 'no-restricted-imports',
                severity: 2,
                message: expect.stringContaining(guidance),
            }),
        );
    });

    it.each([
        ['ts', "import '@vkara/youtube';"],
        ['ts', "import '@vkara/youtube/types';"],
        ['ts', "import '../../youtube/src/index';"],
        ['ts', "export const youtube = import('@vkara/youtube');"],
        ['js', "import '@vkara/youtube';"],
        ['mjs', "import '../../youtube/src/index';"],
        ['cjs', "require('@vkara/youtube');"],
    ])('blocks env-to-YouTube dependency in .%s with %s', async (ext, source) => {
        expect(await diagnostics(repoLint, `packages/env/src/contract.${ext}`, source)).toEqual([
            expect.objectContaining({
                ruleId: 'env-boundary/no-youtube-imports',
                severity: 2,
                message: expect.stringContaining('must not import @vkara/youtube'),
            }),
        ]);
    });

    it.each([
        "export const schema = import('zod');",
        "import '../../youtube-extra/src/index';",
    ])('allows unrelated env dependencies in %s', async (source) => {
        expect(await diagnostics(repoLint, 'packages/env/src/contract.ts', source)).toEqual([]);
    });

    it('allows other packages to load YouTube', async () => {
        expect(
            await diagnostics(repoLint, 'packages/room/src/contract.ts', "import '@vkara/youtube';"),
        ).toEqual([]);
    });

    it.each([
        'apps/api/src/contract.ts',
        'packages/room/src/contract.ts',
        'apps/web/src/contract.tsx',
    ])('allows supported workspace imports in %s', async (filePath) => {
        expect(await diagnostics(repoLint, filePath, "import '@vkara/redis';")).toEqual([]);
    });

    it.each([
        ['packages/env/src/contract.ts', 'zod'],
        ['packages/env/src/contract.ts', './base'],
        ['apps/web/src/contract.tsx', '@vkara/youtube'],
    ])('allows %s importing %s', async (filePath, specifier) => {
        expect(await diagnostics(repoLint, filePath, `import '${specifier}';`)).toEqual([]);
    });

    it.each([
        ['env.VKARA_EXPERIMENTS', 'must not read VKARA_EXPERIMENTS'],
        ['isExperimentsEnabled(env)', 'must not delegate to isExperimentsEnabled'],
        ['env.NEXT_PUBLIC_VKARA_EXPERIMENTS', null],
    ])('enforces browser flag access for %s', async (expression, guidance) => {
        const source = `
            type Flags = { VKARA_EXPERIMENTS: string; NEXT_PUBLIC_VKARA_EXPERIMENTS: string };
            export function isExperimentsEnabled(env: Flags) { return env.VKARA_EXPERIMENTS; }
            export function isExperimentsEnabledOnWeb(env: Flags) { return ${expression}; }
        `;
        const filePath = 'packages/env/src/experiments.ts';
        expect(await diagnostics(repoLint, filePath, source)).toEqual(
            guidance === null
                ? []
                : [
                      expect.objectContaining({
                          ruleId: 'no-restricted-syntax',
                          severity: 2,
                          message: expect.stringContaining(guidance),
                      }),
                  ],
        );
    });

    it.each([
        { label: 'repository root', eslint: repoLint, prefix: 'apps/web/' },
        { label: 'web workspace', eslint: webLint, prefix: '' },
    ])('applies Next and TypeScript rules from the $label', async ({ eslint, prefix }) => {
        const requireImport = "export const config = require('node:path');";
        expect(await diagnostics(eslint, `${prefix}next.config.ts`, requireImport)).toEqual([]);
        expect(await diagnostics(eslint, `${prefix}src/contract.ts`, requireImport)).toEqual([
            expect.objectContaining({
                ruleId: '@typescript-eslint/no-require-imports',
                severity: 2,
            }),
        ]);
        expect(
            await diagnostics(
                eslint,
                `${prefix}src/contract.tsx`,
                'export const art = <img src="/cover.jpg" alt="Cover" />;',
            ),
        ).toEqual([expect.objectContaining({ ruleId: '@next/next/no-img-element', severity: 1 })]);
        expect(await eslint.isPathIgnored(`${prefix}next-env.d.ts`)).toBe(true);
        expect(await eslint.isPathIgnored(`${prefix}.next/contract.ts`)).toBe(true);
    });

    describe.each([
        { label: 'repository root', eslint: repoLint, prefix: 'apps/web/' },
        { label: 'web workspace', eslint: webLint, prefix: '' },
    ])('web import boundary from the $label', ({ eslint, prefix }) => {
        it.each([
            ['src/contract.tsx', "import '../../api/src/room';"],
            ['src/app/api/speech/contract.tsx', "import '../../../../../api/src/room';"],
            ['src/app/api/speech/contract.tsx', "import '../../../../../web/../api/src/room';"],
            ['src/contract.tsx', "import '@/../../api/src/room';"],
            ['src/contract.ts', "export type ApiEnv = typeof import('../../api/src/env');"],
            ['next.config.ts', "export const config = require('../api/src/env');"],
            ['src/contract.js', "import '../../api/src/room';"],
            ['next.config.mjs', "export * from '../api/src/env';"],
            ['src/contract.cjs', "require('../../api/src/room');"],
        ])('blocks %s with %s', async (filePath, source) => {
            expect(await diagnostics(eslint, `${prefix}${filePath}`, source)).toEqual([
                expect.objectContaining({
                    ruleId: 'web-boundary/no-api-imports',
                    severity: 2,
                    message: expect.stringContaining('Do not import from apps/api'),
                }),
            ]);
        });

        it.each([
            ['src/app/api/speech/contract.tsx', "import '../../api/speech/status/route';"],
            ['src/app/api/speech/contract.tsx', "import '../../../../../api-client/src/room';"],
            ['src/contract.tsx', "import '@/app/api/speech/status/route';"],
            ['src/contract.ts', "export type Route = typeof import('./app/api/speech/status/route');"],
            ['next.config.ts', "export const config = require('../api-client/src/env');"],
            ['src/contract.cjs', "require('../../api-client/src/room');"],
            [
                'next.config.ts',
                "export const call = (require: (value: string) => string) => require('../api/src/env');",
            ],
        ])('allows %s with %s', async (filePath, source) => {
            expect(await diagnostics(eslint, `${prefix}${filePath}`, source)).toEqual([]);
        });
    });
});
