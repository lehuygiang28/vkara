import { describe, expect, it } from 'vitest';

import { lazyModule } from '../src/lib/load-module';

const View = () => null;
const memoView = { $$typeof: Symbol.for('react.memo'), type: View };

describe('lazyModule', () => {
    it('wraps a function component', () => {
        expect(lazyModule(View)).toEqual({ default: View });
    });

    it('wraps a memo component object', () => {
        expect(lazyModule(memoView)).toEqual({ default: memoView });
    });

    it('keeps a module default export', () => {
        expect(lazyModule({ default: View })).toEqual({ default: View });
    });
});
