import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const unusedVars = [
    'error',
    {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_',
        destructuredArrayIgnorePattern: '^_',
        ignoreRestSiblings: true,
    },
];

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

export default tseslint.config(
    {
        ignores: [
            '**/node_modules/**',
            '**/dist/**',
            '**/coverage/**',
            '**/.turbo/**',
            'openspec/**',
        ],
    },
    {
        files: ['apps/server/**/*.ts', 'apps/client/**/*.{ts,tsx}', 'packages/**/*.ts'],
        extends: [js.configs.recommended, ...tseslint.configs.recommended],
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
        },
        rules: {
            'no-restricted-imports': ['error', sharedLegacyImports],
            '@typescript-eslint/no-unused-vars': unusedVars,
        },
    },
    {
        files: ['apps/client/**/*.{ts,tsx}'],
        ...reactHooks.configs['recommended-latest'],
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
            'no-restricted-imports': [
                'error',
                {
                    ...sharedLegacyImports,
                    patterns: [
                        ...sharedLegacyImports.patterns,
                        {
                            group: ['../../apps/**', '../../../apps/**', '@/../apps/**'],
                            message:
                                'Packages must not import from apps/. Move shared code to packages/*.',
                        },
                    ],
                },
            ],
        },
    },
);
