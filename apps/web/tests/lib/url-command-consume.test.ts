import { parseUrlCommands } from '@vkara/url-commands';
import { describe, expect, it, vi } from 'vitest';

import { consumeCommandOnce, consumeSessionIntent } from '@/lib/url-command-consume';

describe('consumeCommandOnce', () => {
    it('refuses consume when there is no browser storage', () => {
        expect(typeof window).toBe('undefined');
        expect(consumeCommandOnce('abcdefgh')).toBe(false);
    });

    it('fails closed if the browser denies access to storage', () => {
        vi.stubGlobal('window', {
            get sessionStorage() {
                throw new DOMException('Storage disabled', 'SecurityError');
            },
        });
        try {
            expect(consumeCommandOnce('abcdefgh')).toBe(false);
            expect(consumeSessionIntent(parseUrlCommands('q=ballad'))).toBe(false);
        } finally {
            vi.unstubAllGlobals();
        }
    });
});
