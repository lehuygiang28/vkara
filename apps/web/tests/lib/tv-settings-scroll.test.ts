// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { peekTvSettingsScrollUp, scrollTvSettingsItemIntoView } from '@/lib/tv-settings-scroll';

it('lets focus move normally when the settings rail is unavailable or already at the top', () => {
    const rail = document.createElement('div');
    const scrollTo = vi.spyOn(rail, 'scrollTo');
    rail.scrollTop = 2;
    expect(peekTvSettingsScrollUp(null)).toBe(true);
    expect(peekTvSettingsScrollUp(rail)).toBe(true);
    expect(scrollTo).not.toHaveBeenCalled();
});

it('scrolls focused rows just enough to keep padding and leaves visible rows alone', () => {
    const rail = document.createElement('div');
    const row = document.createElement('button');
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 100, 200));
    const bounds = vi.spyOn(row, 'getBoundingClientRect');
    rail.scrollTop = 50;

    scrollTvSettingsItemIntoView(rail, null);
    expect(rail.scrollTop).toBe(50);
    bounds.mockReturnValue(new DOMRect(0, 105, 50, 20));
    scrollTvSettingsItemIntoView(rail, row);
    expect(rail.scrollTop).toBe(43);
    bounds.mockReturnValue(new DOMRect(0, 275, 50, 20));
    scrollTvSettingsItemIntoView(rail, row);
    expect(rail.scrollTop).toBe(50);
    bounds.mockReturnValue(new DOMRect(0, 150, 50, 20));
    scrollTvSettingsItemIntoView(rail, row);
    expect(rail.scrollTop).toBe(50);
});
