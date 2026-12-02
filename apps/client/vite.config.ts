import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { vendorChunk } from './src/lib/vendor-chunk';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
    plugins: [react()],
    build: {
        target: 'chrome76',
        cssTarget: 'chrome76',
        rollupOptions: {
            output: {
                manualChunks(id) {
                    return vendorChunk(id);
                },
            },
        },
    },
    resolve: {
        alias: {
            '@': path.join(root, 'src'),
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
            '/config': 'http://localhost:3000',
        },
    },
});
