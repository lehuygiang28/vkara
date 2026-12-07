import { expect, it } from 'vitest';
import en from '@/locales/en';
import vi from '@/locales/vi';

it('accepts the same interpolation arguments after switching languages', () => {
    expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
    const placeholders = (text: string) => [...new Set(text.match(/\{[^{}]+\}/g))].sort();
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
        expect(placeholders(vi[key]), key).toEqual(placeholders(en[key]));
    }
});
