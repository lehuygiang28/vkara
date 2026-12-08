import { readFileSync } from 'node:fs';
import { createContext, Script } from 'node:vm';
import { expect, it } from 'vitest';

const entry = new URL('../../apps/web/public/tv-polyfills.js', import.meta.url);
const polyfills = new Script(readFileSync(entry, 'utf8'), { filename: entry.pathname });

function browser(setup: string) {
    const context = createContext();
    new Script(`globalThis.window = globalThis; ${setup}`).runInContext(context);
    polyfills.runInContext(context);
    return (code: string): unknown => new Script(code).runInContext(context);
}

it('restores string replacements and relative indexing in a legacy browser', () => {
    const evaluate = browser(`
        delete String.prototype.replaceAll;
        delete Array.prototype.at;
        delete String.prototype.at;
    `);

    expect(evaluate(`'a.b.c'.replaceAll('.', ':')`)).toBe('a:b:c');
    expect(evaluate(`'aba'.replaceAll(/a/g, 'x')`)).toBe('xbx');
    expect(() => evaluate(`'aba'.replaceAll(/a/, 'x')`)).toThrow(/non-global RegExp/);
    expect(evaluate(`[10, 20, 30].at(-1.8)`)).toBe(30);
    expect(evaluate(`[10, 20, 30].at(-4)`)).toBeUndefined();
    expect(evaluate(`'kara'.at(-2)`)).toBe('r');
    expect(evaluate(`'kara'.at(4)`)).toBeUndefined();
});

it('finds the last match and distinguishes inherited and own properties', () => {
    const evaluate = browser(`
        delete Array.prototype.findLast;
        delete Array.prototype.findLastIndex;
        delete Object.hasOwn;
    `);

    expect(
        evaluate(
            `[3, 4, 5, 6].findLast(function (n) { return n % this.divisor; }, { divisor: 2 })`,
        ),
    ).toBe(5);
    expect(evaluate(`[3, 4, 5, 6].findLastIndex(n => n % 2)`)).toBe(2);
    expect(evaluate(`[3, 4, 5, 6].findLastIndex(n => n === 0)`)).toBe(-1);
    expect(evaluate(`[].findLast(() => true)`)).toBeUndefined();
    expect(evaluate(`Object.hasOwn(Object.create({ tv: true }), 'tv')`)).toBe(false);
    expect(evaluate(`Object.hasOwn({ tv: undefined }, 'tv')`)).toBe(true);
});

it('formats deterministic random bytes as UUID v4 and clones plain UI state', () => {
    const evaluate = browser(`
        globalThis.crypto = { getRandomValues(bytes) { bytes.fill(255); return bytes; } };
        delete globalThis.structuredClone;
    `);

    expect(evaluate(`crypto.randomUUID()`)).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
    expect(
        evaluate(`
        const state = { queue: [{ title: 'original' }] };
        const cloned = structuredClone(state);
        cloned.queue[0].title = 'changed';
        [state.queue[0].title, cloned.queue[0].title];
    `),
    ).toEqual(['original', 'changed']);
    expect(evaluate(`structuredClone(undefined)`)).toBeUndefined();
});

it('leaves native methods intact and boots without crypto or MediaQueryList', () => {
    const evaluate = browser(`
        delete globalThis.crypto;
        delete globalThis.MediaQueryList;
        const native = [String.prototype.replaceAll, Array.prototype.at, String.prototype.at,
            Object.hasOwn, Array.prototype.findLast, Array.prototype.findLastIndex];
    `);

    expect(
        evaluate(`[
        String.prototype.replaceAll, Array.prototype.at, String.prototype.at,
        Object.hasOwn, Array.prototype.findLast, Array.prototype.findLastIndex
    ].every((method, index) => method === native[index])`),
    ).toBe(true);
    expect(evaluate(`typeof crypto`)).toBe('undefined');
});

it.each([
    ["'ab'.replaceAll('', '-')", '-a-b-'],
    ["''.replaceAll('', '-')", '-'],
    ["'a.a'.replaceAll('.', '[$&]')", 'a[.]a'],
    ["'aba'.replaceAll('a', (match, index, input) => match + index + input.length)", 'a03ba23'],
    ["'a+b+c'.replaceAll('+', '-')", 'a-b-c'],
    ["'\\ud83d\\ude00'.replaceAll('', '-')", '-\ud83d-\ude00-'],
    ["'nullish null'.replaceAll(null, '!')", '!ish !'],
    ["String.prototype.replaceAll.call(121, 1, 'x')", 'x2x'],
    ["'abc'.replaceAll({ [Symbol.replace]: (text, value) => text + value }, '!')", 'abc!'],
    ["'abc'.replaceAll({ [Symbol.match]: true, flags: 'g', toString: () => 'b' }, '-')", 'a-c'],
])('matches native replacement semantics for %s', (expression, expected) => {
    const evaluate = browser('delete String.prototype.replaceAll;');
    expect(evaluate(expression)).toBe(expected);
});

it('rejects missing receivers and checks global flags before calling a custom replacement', () => {
    const evaluate = browser('delete String.prototype.replaceAll;');
    expect(() => evaluate(`String.prototype.replaceAll.call(null, 'a', 'x')`)).toThrow(/receiver/);
    expect(() =>
        evaluate(`'abc'.replaceAll({
        [Symbol.match]: true, flags: 'i', [Symbol.replace]: () => { throw new Error('unexpected call'); }
    }, '-')`),
    ).toThrow(/non-global RegExp/);
});
