import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { Window } from '../../apps/web/node_modules/happy-dom';
import { expect, it } from 'vitest';

const entry = new URL('../../apps/web/public/translate-dom-guard.js', import.meta.url);
const guard = new Script(readFileSync(entry, 'utf8'), { filename: entry.pathname });

it('boots when there is no DOM constructor or usable prototype', () => {
    expect(() => guard.runInNewContext({})).not.toThrow();
    expect(() => guard.runInNewContext({ Node: () => {} })).not.toThrow();
});

it('keeps DOM commits working after translation wraps text without touching foreign children', async () => {
    const window = new Window();
    const prototype = window.Node.prototype;
    const { insertBefore, removeChild } = prototype;
    try {
        const parent = window.document.createElement('div');
        const font = window.document.createElement('font');
        const nested = window.document.createElement('font');
        const moved = window.document.createTextNode('translated');
        const tail = window.document.createTextNode('tail');
        const other = window.document.createElement('div');
        const foreign = window.document.createTextNode('foreign');
        nested.appendChild(moved);
        font.appendChild(nested);
        parent.append(font, tail);
        other.append(foreign);

        guard.runInNewContext({ Node: window.Node });

        const inserted = window.document.createTextNode('new ');
        expect(parent.insertBefore(inserted, moved)).toBe(inserted);
        expect([...parent.childNodes]).toEqual([inserted, font, tail]);
        expect(parent.removeChild(moved)).toBe(font);
        expect(parent.removeChild(foreign)).toBe(foreign);
        expect(parent.insertBefore(font, foreign)).toBe(font);
        expect(other.textContent).toBe('foreign');
        expect(font.parentNode).toBeNull();
        expect(parent.removeChild(tail)).toBe(tail);
        expect(parent.insertBefore(tail, null)).toBe(tail);
        expect(parent.textContent).toBe('new tail');
    } finally {
        prototype.insertBefore = insertBefore;
        prototype.removeChild = removeChild;
        await window.happyDOM.close();
    }
});
