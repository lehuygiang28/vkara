// @vitest-environment happy-dom

import { afterEach, expect, it, vi } from 'vitest';

import { getDeviceId, getDeviceIdOrEmpty, getOrCreateDeviceId } from '@/lib/device-id';

const key = 'vkara_device_id';

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
    document.cookie = 'vkara_did=; max-age=0; path=/';
});

it('leaves a fresh browser untouched on read and reuses an ID through loss of either copy', () => {
    expect(getDeviceId()).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
    expect(document.cookie).not.toContain('vkara_did=');

    const id = getDeviceIdOrEmpty();
    expect(id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[a-f0-9]{4}-[a-f0-9]{12}$/i);
    expect(localStorage.getItem(key)).toBe(id);
    expect(document.cookie).toContain(`vkara_did=${id}`);

    localStorage.removeItem(key);
    expect(getDeviceId()).toBe(id);
    expect(localStorage.getItem(key)).toBeNull();
    expect(getOrCreateDeviceId()).toBe(id);
    expect(localStorage.getItem(key)).toBe(id);

    document.cookie = 'vkara_did=; max-age=0; path=/';
    expect(getOrCreateDeviceId()).toBe(id);
    expect(document.cookie).toContain(`vkara_did=${id}`);
});

it('keeps a decoded cookie identity when the browser denies access to localStorage', () => {
    document.cookie = 'vkara_did=original%2Fseat%3D1; path=/';
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
        throw new DOMException('Storage blocked', 'SecurityError');
    });

    expect(getDeviceId()).toBe('original/seat=1');
    expect(getOrCreateDeviceId()).toBe('original/seat=1');
});

it('replaces an unreadable cookie even without randomUUID support', () => {
    document.cookie = 'vkara_did=%ZZ; path=/';
    vi.stubGlobal('crypto', undefined);

    expect(getDeviceId()).toBeNull();
    const id = getDeviceIdOrEmpty();
    expect(id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[a-f0-9]{4}-[a-f0-9]{12}$/i);
    expect(localStorage.getItem(key)).toBe(id);
    expect(document.cookie).toContain(`vkara_did=${id}`);
});

it('does not produce an identity when called on the server', () => {
    vi.stubGlobal('window', undefined);
    vi.stubGlobal('document', undefined);

    expect(getDeviceId()).toBeNull();
    expect(getOrCreateDeviceId()).toBeNull();
    expect(getDeviceIdOrEmpty()).toBe('');
});

it('backfills the cookie when localStorage already holds an id', () => {
    localStorage.setItem(key, 'stored-device-id');
    document.cookie = 'vkara_did=; max-age=0; path=/';

    expect(getOrCreateDeviceId()).toBe('stored-device-id');
    expect(document.cookie).toContain('vkara_did=stored-device-id');
});

it('treats an empty cookie value as missing identity', () => {
    document.cookie = 'vkara_did=; path=/';
    expect(getDeviceId()).toBeNull();
});

it('hydrates localStorage from the cookie when storage is empty', () => {
    document.cookie = 'vkara_did=persisted-cookie; path=/';

    expect(getOrCreateDeviceId()).toBe('persisted-cookie');
    expect(localStorage.getItem(key)).toBe('persisted-cookie');
});

it('ignores empty localStorage values and mints a new id', () => {
    localStorage.setItem(key, '');

    const id = getOrCreateDeviceId();
    expect(id).toMatch(/^[a-f0-9-]{36}$/i);
    expect(localStorage.getItem(key)).toBe(id);
});

it('returns a minted id even when localStorage writes are blocked', () => {
    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });

    const id = getOrCreateDeviceId();
    expect(id).toMatch(/^[a-f0-9-]{36}$/i);
    expect(getDeviceId()).toBe(id);
    expect(document.cookie).toContain(`vkara_did=${id}`);
    expect(setItem).toHaveBeenCalledWith(key, id);
});

it('hydrates from cookie without writing when storage is read-only', () => {
    document.cookie = 'vkara_did=cookie-only; path=/';
    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });

    expect(getOrCreateDeviceId()).toBe('cookie-only');
    expect(getDeviceId()).toBe('cookie-only');
    expect(setItem).toHaveBeenCalledWith(key, 'cookie-only');
});


