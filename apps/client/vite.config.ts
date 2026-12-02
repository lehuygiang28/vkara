import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
    build: {
        target: 'chrome76',
        cssTarget: 'chrome76',
    },
    resolve: {
        alias: {
            '@': path.join(root, 'src'),
            'next/navigation': path.join(root, 'src/compat/navigation.tsx'),
            'next/image': path.join(root, 'src/compat/image.tsx'),
            'next/dynamic': path.join(root, 'src/compat/dynamic.tsx'),
            'next/script': path.join(root, 'src/compat/script.tsx'),
            'next/font/google': path.join(root, 'src/compat/font.ts'),
            '@sentry/nextjs': path.join(root, 'src/compat/sentry.ts'),
        },
    },
    server: {
        port: 5173,
        proxy: {
            '/ws': { target: 'http://localhost:3000', ws: true },
            '/search': 'http://localhost:3000',
            '/suggestions': 'http://localhost:3000',
            '/related': 'http://localhost:3000',
            '/playlist': 'http://localhost:3000',
            '/check-embeddable': 'http://localhost:3000',
            '/health': 'http://localhost:3000',
        },
    },
});
