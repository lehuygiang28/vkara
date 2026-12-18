import { isExperimentsEnabled, type ExperimentsEnvValues } from '@vkara/env';

import { resolveIdlePlaylist, type IdlePlaylistSource } from './idle-playlist';

export type PublicConfigResponse = {
    experimentsEnabled: boolean;
    idlePlaylist: IdlePlaylistSource | null;
};

export function buildPublicConfig(
    env: Pick<ExperimentsEnvValues, 'VKARA_EXPERIMENTS'>,
    options: { idlePlaylistUrl?: string } = {},
): PublicConfigResponse {
    return {
        experimentsEnabled: isExperimentsEnabled(env),
        idlePlaylist: resolveIdlePlaylist(options.idlePlaylistUrl),
    };
}
