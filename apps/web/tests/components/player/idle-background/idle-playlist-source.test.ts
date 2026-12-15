// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveIdlePlaylistUrl } from '@/components/player/idle-background/idle-playlist-source';

const envKey = 'NEXT_PUBLIC_VKARA_IDLE_PLAYLIST_URL';
const envUrl = 'https://www.youtube.com/playlist?list=PL_env-123456789';
const overrideUrl = 'https://www.youtube.com/playlist?list=PL_override-123456789';

beforeEach(() => {
    vi.stubEnv(envKey, undefined);
    vi.stubEnv('NODE_ENV', 'test');
});

afterEach(() => {
    delete window.__VKARA_IDLE_PLAYLIST_URL__;
    vi.unstubAllEnvs();
});

describe('resolveIdlePlaylistUrl', () => {
    it('uses the configured environment URL', () => {
        vi.stubEnv(envKey, envUrl);

        expect(resolveIdlePlaylistUrl()).toBe(envUrl);
    });

    it.each(['development', 'test'])('prefers the window override in %s', (mode) => {
        vi.stubEnv('NODE_ENV', mode);
        vi.stubEnv(envKey, envUrl);
        window.__VKARA_IDLE_PLAYLIST_URL__ = overrideUrl;

        expect(resolveIdlePlaylistUrl()).toBe(overrideUrl);
    });

    it('ignores the window override in production', () => {
        vi.stubEnv('NODE_ENV', 'production');
        vi.stubEnv(envKey, envUrl);
        window.__VKARA_IDLE_PLAYLIST_URL__ = overrideUrl;

        expect(resolveIdlePlaylistUrl()).toBe(envUrl);
    });

    it('defaults to an empty string with no configured URL', () => {
        expect(resolveIdlePlaylistUrl()).toBe('');
    });
});
