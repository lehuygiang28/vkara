import { defineConfig } from 'vitest/config';
import base from './vitest.config.mts';

export default defineConfig({
    test: {
        ...base.test,
        coverage: {
            provider: 'v8',
            all: true,
            include: ['{apps,packages,scripts,containers,tooling}/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}', '*.{js,mjs,ts,mts}'],
            exclude: [
                '**/{tests,__tests__,node_modules,vendor,generated,dist,build,out,.next,.expo,coverage}/**',
                '**/*.{test,spec}.*',
                '**/*.d.{ts,mts,cts}',
                '**/*.min.js',
                'vitest*.mts',
            ],
            reportsDirectory: 'coverage/repo',
            reporter: ['text-summary', 'json-summary'],
            thresholds: { lines: 100, statements: 100, functions: 100, branches: 100 },
        },
    },
});
