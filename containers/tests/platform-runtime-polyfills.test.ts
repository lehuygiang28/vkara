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

it.each([
    ['undefined', 10],
    ['NaN', 10],
    ['-0.5', 10],
    ['"2"', 30],
    ['Infinity', undefined],
    ['-Infinity', undefined],
])('coerces the relative index %s', (index, expected) => {
    const evaluate = browser('delete Array.prototype.at;');
    expect(evaluate(`[10, 20, 30].at(${index})`)).toBe(expected);
});

it('walks sparse lists from the end and passes the same receiver to both predicates', () => {
    const evaluate = browser(`
        delete Array.prototype.findLast;
        delete Array.prototype.findLastIndex;
    `);
    for (const method of ['findLast', 'findLastIndex']) {
        expect(
            evaluate(`(() => {
            const list = ['first', , 'last'];
            const visits = [];
            const result = list.${method}((value, index, receiver) => {
                visits.push([value, index, receiver === list]);
                return index === 1;
            });
            return [result, visits];
        })()`),
        ).toEqual([
            method === 'findLast' ? undefined : 1,
            [
                ['last', 2, true],
                [undefined, 1, true],
            ],
        ]);
    }
});

it.each([
    ['undefined', 'en'],
    ['null', 'en'],
    ["'vi-VN'", 'vi-VN'],
    ["{ toString: () => 'fr' }", 'fr'],
])('provides the documented cardinal fallback for locale %s', (locale, expected) => {
    const evaluate = browser('delete Intl.PluralRules;');
    expect(
        evaluate(`(() => {
        const rules = new Intl.PluralRules(${locale});
        return [rules.select(0), rules.select(1), rules.select(12), rules.resolvedOptions()];
    })()`),
    ).toEqual(['other', 'other', 'other', { locale: expected, type: 'cardinal' }]);
});

it('boots without Intl and preserves native plural rules, promises, cloning, and UUID methods', () => {
    expect(browser('delete globalThis.Intl;')('typeof Intl')).toBe('undefined');
    const evaluate = browser(`
        globalThis.structuredClone = value => value;
        globalThis.crypto = { randomUUID: () => 'native' };
        const methods = [Intl.PluralRules, Promise.allSettled, structuredClone, crypto.randomUUID];
    `);
    expect(
        evaluate(`[Intl.PluralRules, Promise.allSettled, structuredClone, crypto.randomUUID]
        .every((method, i) => method === methods[i])`),
    ).toBe(true);
});

it.each(['items', 'new Set(items)', 'items.values()'])(
    'settles %s in input order',
    async (input) => {
        const evaluate = browser(`delete Promise.allSettled;
        let finish;
        const items = [new Promise(resolve => { finish = resolve; }),
            Promise.reject('offline'), { then: resolve => resolve('thenable') }, 0];
    `);
        const result = evaluate(`Promise.allSettled(${input})`);
        evaluate(`finish('first')`);
        await expect(result).resolves.toEqual([
            { status: 'fulfilled', value: 'first' },
            { status: 'rejected', reason: 'offline' },
            { status: 'fulfilled', value: 'thenable' },
            { status: 'fulfilled', value: 0 },
        ]);
    },
);

it('resolves an empty flush and rejects an iterable that fails before it can be read', async () => {
    const evaluate = browser('delete Promise.allSettled;');
    await expect(evaluate('Promise.allSettled([])')).resolves.toEqual([]);
    await expect(
        evaluate(`Promise.allSettled({
        *[Symbol.iterator]() { throw new Error('cannot read events'); }
    })`),
    ).rejects.toThrow('cannot read events');
});

it('bridges only callable change listeners to the old media query API', () => {
    const evaluate = browser(`
        globalThis.MediaQueryList = class {
            listeners = new Set();
            addListener(fn) { this.listeners.add(fn); }
            removeListener(fn) { this.listeners.delete(fn); }
        };
    `);
    expect(
        evaluate(`(() => {
        const media = new MediaQueryList();
        const received = [];
        const listener = event => received.push(event.matches);
        media.addEventListener('resize', listener);
        media.addEventListener('change', {});
        media.addEventListener('change', listener);
        media.removeEventListener('resize', listener);
        media.removeEventListener('change', null);
        for (const notify of media.listeners) notify({ matches: true });
        media.removeEventListener('change', listener);
        for (const notify of media.listeners) notify({ matches: false });
        media.removeListener = undefined;
        media.removeEventListener('change', listener);
        return [received, media.listeners.size];
    })()`),
    ).toEqual([[true], 0]);
});

it.each([
    ['a prototype-less constructor', '() => {}', 'undefined'],
    ['no legacy API', 'class {}', 'undefined'],
    ['a native EventTarget', 'class { addListener() {} addEventListener() {} }', 'function'],
])('leaves media queries alone with %s', (_label, constructor, expected) => {
    const evaluate = browser(`
        globalThis.MediaQueryList = (${constructor});
        const native = MediaQueryList.prototype?.addEventListener;
    `);
    expect(evaluate('typeof MediaQueryList.prototype?.addEventListener')).toBe(expected);
    expect(evaluate('MediaQueryList.prototype?.addEventListener === native')).toBe(true);
    expect(evaluate('typeof MediaQueryList.prototype?.removeEventListener')).toBe('undefined');
});
