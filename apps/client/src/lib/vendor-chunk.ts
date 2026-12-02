/** Names a vendor bundle. Application files stay in the main chunk. */
export function vendorChunk(id: string): string | undefined {
    if (id.includes('node_modules/react-dom/') || id.includes('node_modules/react/')) {
        return 'react';
    }
    if (id.includes('node_modules/@tanstack/react-query/')) return 'query';
    if (id.includes('node_modules/framer-motion/')) return 'motion';
    if (id.includes('node_modules/@radix-ui/')) return 'radix';
    return undefined;
}
