import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { resolveIdlePlaylist } from '@/modules/idle-playlist';

const apiDir = fileURLToPath(new URL('../../', import.meta.url));

/** Load env.ts in a fresh process, then read the value the way the /config handler does. */
function readAfterEnvLoad(value: string | undefined): string | undefined {
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.VKARA_IDLE_PLAYLIST_URL;
    if (value !== undefined) env.VKARA_IDLE_PLAYLIST_URL = value;

    const result = spawnSync(
        'bun',
        [
            '-e',
            "await import('./src/env.ts'); console.log(JSON.stringify(process.env.VKARA_IDLE_PLAYLIST_URL ?? null));",
        ],
        { cwd: apiDir, env, encoding: 'utf8' },
    );
    expect(result.status, result.stderr).toBe(0);
    const out = JSON.parse(result.stdout.trim().split('\n').pop() ?? 'null') as string | null;
    return out ?? undefined;
}

describe('VKARA_IDLE_PLAYLIST_URL after env.ts loads', () => {
    it('is undefined when unset, so the default playlist is served', () => {
        const raw = readAfterEnvLoad(undefined);
        expect(raw).toBeUndefined();
        expect(resolveIdlePlaylist(raw)).toEqual({ type: 'playlist', listId: 'PLRifuE5ieefo' });
    });

    it('stays an empty string when set to empty, so the feature is off', () => {
        const raw = readAfterEnvLoad('');
        expect(raw).toBe('');
        expect(resolveIdlePlaylist(raw)).toBeNull();
    });

    it('keeps a configured value', () => {
        const url = 'https://youtube.com/playlist?list=PL_custom-123456789';
        const raw = readAfterEnvLoad(url);
        expect(raw).toBe(url);
        expect(resolveIdlePlaylist(raw)).toEqual({
            type: 'playlist',
            listId: 'PL_custom-123456789',
        });
    });
});
