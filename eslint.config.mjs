import path from 'node:path';
import { fileURLToPath } from 'node:url';

import js from '@eslint/js';
import { FlatCompat } from '@eslint/eslintrc';
import tseslint from 'typescript-eslint';

const repoRoot = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.join(repoRoot, 'apps/api');
const webRoot = path.join(repoRoot, 'apps/web');

const compat = new FlatCompat({
    baseDirectory: webRoot,
});

export const sharedLegacyImports = {
    paths: [
        {
            name: '@vkara/shared-types',
            message: 'Use @vkara/youtube, @vkara/room, or @vkara/validators.',
        },
        {
            name: '@vkara/shared-utils',
            message: 'Use @vkara/youtube, @vkara/room, or @vkara/personalization.',
        },
        {
            name: '@vkara/shared-infra',
            message: 'Use @vkara/redis.',
        },
    ],
    patterns: [
        {
            group: ['@vkara/shared-*'],
            message: 'Legacy shared-* packages were removed from the monorepo.',
        },
    ],
};

const packageImportRestrictions = {
    ...sharedLegacyImports,
    patterns: [
        ...sharedLegacyImports.patterns,
        {
            group: ['../../apps/**', '../../../apps/**', '@/../apps/**'],
            message: 'Packages must not import from apps/. Move shared code to packages/*.',
        },
    ],
};

function importBoundaryRule({ targetRoot, aliasRoot, packageName, message }) {
    return {
        meta: { messages: { blockedImport: message } },
        create(context) {
            const importerDirectory = path.dirname(context.physicalFilename);

            function checkSpecifier(node) {
                const specifier = node?.value;
                if (typeof specifier !== 'string') return;

                let target;
                if (aliasRoot && specifier.startsWith('@/')) {
                    target = path.join(aliasRoot, specifier.slice(2));
                } else if (specifier.startsWith('./') || specifier.startsWith('../')) {
                    target = path.resolve(importerDirectory, specifier);
                }

                if (
                    target === targetRoot ||
                    target?.startsWith(`${targetRoot}${path.sep}`) ||
                    (packageName &&
                        (specifier === packageName || specifier.startsWith(`${packageName}/`)))
                ) {
                    context.report({ node, messageId: 'blockedImport' });
                }
            }

            const checkImport = ({ source }) => checkSpecifier(source);
            return {
                ImportDeclaration: checkImport,
                ExportNamedDeclaration: checkImport,
                ExportAllDeclaration: checkImport,
                ImportExpression: checkImport,
                TSImportType: checkImport,
                'CallExpression[callee.name="require"]'(node) {
                    if (context.sourceCode.isGlobalReference(node.callee)) {
                        checkSpecifier(node.arguments[0]);
                    }
                },
            };
        },
    };
}

const webBoundaryPlugin = {
    rules: {
        'no-api-imports': importBoundaryRule({
            targetRoot: apiRoot,
            aliasRoot: path.join(webRoot, 'src'),
            message: 'Do not import from apps/api. Move shared code to packages/*.',
        }),
    },
};

const envBoundaryPlugin = {
    rules: {
        'no-youtube-imports': importBoundaryRule({
            targetRoot: path.join(repoRoot, 'packages/youtube'),
            packageName: '@vkara/youtube',
            message: '@vkara/env must not import @vkara/youtube.',
        }),
    },
};

/** @param {string} [fileRoot] Path prefix for globs (`apps/web` from repo root, `` from apps/web). */
export function createWebEslintConfigs(fileRoot = 'apps/web') {
    const prefix = fileRoot ? `${fileRoot.replace(/\/$/, '')}/` : '';

    return [
        ...compat.extends('next/core-web-vitals', 'next/typescript').map((config) => ({
            ...config,
            files: [`${prefix}**/*.{ts,tsx}`],
        })),
        {
            files: [`${prefix}next.config.ts`],
            rules: {
                '@typescript-eslint/no-require-imports': 'off',
            },
        },
        {
            files: [`${prefix}**/*.{ts,tsx}`],
            rules: {
                'no-restricted-imports': ['error', sharedLegacyImports],
            },
        },
        {
            files: [`${prefix}**/*.{ts,tsx,js,mjs,cjs}`],
            plugins: { 'web-boundary': webBoundaryPlugin },
            rules: {
                'web-boundary/no-api-imports': 'error',
            },
        },
    ];
}

export default tseslint.config(
    {
        ignores: [
            '**/node_modules/**',
            '**/.next/**',
            '**/dist/**',
            '**/coverage/**',
            '**/.turbo/**',
            '**/bun.lock',
            'openspec/**',
            'apps/web/next-env.d.ts',
            'apps/web/.next/**',
        ],
    },
    {
        files: ['apps/api/**/*.ts', 'packages/**/*.ts'],
        extends: [js.configs.recommended, ...tseslint.configs.recommended],
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
        },
        rules: {
            'no-restricted-imports': ['error', sharedLegacyImports],
        },
    },
    {
        files: ['packages/env/src/experiments.ts'],
        rules: {
            'no-restricted-syntax': [
                'error',
                {
                    selector:
                        'FunctionDeclaration[id.name="isExperimentsEnabledOnWeb"] MemberExpression[object.name="env"][property.name="VKARA_EXPERIMENTS"]',
                    message:
                        'Browser helpers must not read VKARA_EXPERIMENTS; use NEXT_PUBLIC_VKARA_EXPERIMENTS only.',
                },
                {
                    selector:
                        'FunctionDeclaration[id.name="isExperimentsEnabledOnWeb"] CallExpression[callee.name="isExperimentsEnabled"]',
                    message:
                        'Browser helpers must not delegate to isExperimentsEnabled (server-only VKARA_EXPERIMENTS).',
                },
            ],
        },
    },
    {
        files: ['packages/**/*.ts'],
        rules: {
            'no-restricted-imports': ['error', packageImportRestrictions],
        },
    },
    {
        files: ['packages/env/**/*.{ts,js,mjs,cjs}'],
        plugins: { 'env-boundary': envBoundaryPlugin },
        rules: {
            'env-boundary/no-youtube-imports': 'error',
        },
    },
    ...createWebEslintConfigs('apps/web'),
);
