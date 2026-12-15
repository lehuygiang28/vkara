import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('scopes the over-video QR vignette to /tv without gradients or backdrop filters', () => {
    const css = readFileSync(new URL('../../../../src/app/tv-tokens.css', import.meta.url), 'utf8');
    const rule = css.match(/\[data-tv-route\]\s+\.tv-idle-qr-zone--over-video\s*\{([^}]*)\}/);

    expect(rule, 'Expected a /tv-scoped over-video QR rule').not.toBeNull();
    expect(rule?.[1]).not.toMatch(/gradient|backdrop-filter/i);
});
