import { DEFAULT_IDLE_START_SECONDS } from './idle-playlist-order';

export type IdlePlaybackOptions = {
    shuffle: boolean;
    startAtSeconds: number;
};

const DEFAULTS: IdlePlaybackOptions = { shuffle: true, startAtSeconds: DEFAULT_IDLE_START_SECONDS };

let current: IdlePlaybackOptions = DEFAULTS;

/** Record the room's idle playback options selected by the host. */
export function publishIdlePlaybackOptions(options: IdlePlaybackOptions): void {
    current = options;
}

export function readIdlePlaybackOptions(): IdlePlaybackOptions {
    return current;
}
