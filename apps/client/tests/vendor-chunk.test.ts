import { describe, expect, it } from 'vitest';

import { vendorChunk } from '../src/lib/vendor-chunk';

describe('vendorChunk', () => {
    it('keeps application source in the main chunk', () => {
        expect(vendorChunk('/repo/apps/client/src/main.tsx')).toBeUndefined();
    });

    it('puts React in its own chunk', () => {
        expect(vendorChunk('/repo/node_modules/react/index.js')).toBe('react');
        expect(vendorChunk('/repo/node_modules/react-dom/client.js')).toBe('react');
    });

    it('puts the query cache, motion, and Radix in their own chunks', () => {
        expect(vendorChunk('/repo/node_modules/@tanstack/react-query/build/useQuery.js')).toBe('query');
        expect(vendorChunk('/repo/node_modules/framer-motion/dist/index.js')).toBe('motion');
        expect(vendorChunk('/repo/node_modules/@radix-ui/react-dialog/dist/index.js')).toBe('radix');
    });
});
