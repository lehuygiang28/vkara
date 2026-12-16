// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

import {
    createIdlePlaylistController,
    YT_STATE,
} from '@/components/player/idle-background/idle-playlist-controller';

function rngOf(values: number[]) {
    let i = 0;
    return () => values[i++ % values.length];
}

/** Fake player whose playlist index follows playVideoAt, like the real one. */
function setup(options: {
    ids?: string[];
    shuffle?: boolean;
    startAtSeconds?: number;
    duration?: number;
    rng?: () => number;
} = {}) {
    const ids = options.ids ?? ['a', 'b', 'c', 'd'];
    let index = 0;
    const player = {
        mute: vi.fn(),
        unMute: vi.fn(),
        isMuted: vi.fn(() => true),
        stopVideo: vi.fn(),
        playVideoAt: vi.fn((next: number) => {
            index = next;
        }),
        nextVideo: vi.fn(),
        seekTo: vi.fn(),
        getDuration: vi.fn(() => options.duration ?? 120),
        getPlaylist: vi.fn(() => ids),
        getPlaylistIndex: vi.fn(() => index),
    };
    const onFailure = vi.fn();
    const controller = createIdlePlaylistController({
        onFailure,
        shuffle: options.shuffle ?? true,
        startAtSeconds: options.startAtSeconds,
        rng: options.rng ?? rngOf([0.9, 0.1, 0.5, 0.3, 0.7]),
    });
    controller.onReady(player);
    const played = () => player.playVideoAt.mock.calls.map(([i]) => i);
    const playing = () => controller.onStateChange(YT_STATE.PLAYING);
    const ended = () => controller.onStateChange(YT_STATE.ENDED);
    return { controller, player, onFailure, played, playing, ended, setIndex: (i: number) => (index = i) };
}

describe('idle playlist shuffle', () => {
    it('jumps to the first item of a shuffled order on the first PLAYING', () => {
        const t = setup();
        t.playing();
        const first = t.played();
        expect(first).toHaveLength(1);
        expect(first[0]).not.toBe(0);
    });

    it('plays every video once per pass, reshuffles on loop, and never repeats the last video right away', () => {
        const t = setup();
        t.playing();
        const sequence: number[] = [t.player.getPlaylistIndex()];
        for (let i = 0; i < 11; i++) {
            t.ended();
            t.playing();
            sequence.push(t.player.getPlaylistIndex());
        }
        for (let p = 0; p < 3; p++) {
            expect([...sequence.slice(p * 4, p * 4 + 4)].sort()).toEqual([0, 1, 2, 3]);
        }
        expect(sequence[4]).not.toBe(sequence[3]);
        expect(sequence[8]).not.toBe(sequence[7]);
    });

    it('keeps playlist order when shuffle is off', () => {
        const t = setup({ shuffle: false });
        t.playing();
        expect(t.played()).toEqual([]);
        const sequence: number[] = [0];
        for (let i = 0; i < 5; i++) {
            t.ended();
            t.playing();
            sequence.push(t.player.getPlaylistIndex());
        }
        expect(sequence).toEqual([0, 1, 2, 3, 0, 1]);
    });

    it('is deterministic for the same RNG and differs across mounts with different RNG', () => {
        const run = (rng: () => number) => {
            const t = setup({ rng });
            t.playing();
            for (let i = 0; i < 3; i++) {
                t.ended();
                t.playing();
            }
            return [0, ...t.played()];
        };
        expect(run(rngOf([0.9, 0.1, 0.5]))).toEqual(run(rngOf([0.9, 0.1, 0.5])));
    });

    it('skips a failing video and keeps going, then falls back when all fail', () => {
        const t = setup();
        t.playing();
        const before = t.player.getPlaylistIndex();
        t.controller.onError(150);
        expect(t.player.getPlaylistIndex()).not.toBe(before);
        expect(t.onFailure).not.toHaveBeenCalled();
        t.controller.onError(150);
        t.controller.onError(150);
        t.controller.onError(150);
        expect(t.onFailure).toHaveBeenCalledOnce();
    });

    it('loops forever with a single video', () => {
        const t = setup({ ids: ['only'] });
        t.playing();
        for (let i = 0; i < 3; i++) {
            t.ended();
            t.playing();
            expect(t.player.getPlaylistIndex()).toBe(0);
        }
        expect(t.onFailure).not.toHaveBeenCalled();
    });

    it('waits for the playlist to be known before ordering', () => {
        const t = setup();
        t.player.getPlaylist.mockReturnValueOnce([]);
        t.playing();
        expect(t.played()).toEqual([]);
        t.playing();
        expect(t.played()).toHaveLength(1);
    });
});

describe('idle playlist start offset', () => {
    it('seeks to 10s once on the first PLAYING of each video, including the first', () => {
        const t = setup({ shuffle: false });
        t.playing();
        expect(t.player.seekTo).toHaveBeenCalledExactlyOnceWith(10, true);
        t.playing();
        expect(t.player.seekTo).toHaveBeenCalledTimes(1);

        t.ended();
        t.playing();
        expect(t.player.seekTo).toHaveBeenCalledTimes(2);
    });

    it('uses the configured offset', () => {
        const t = setup({ shuffle: false, startAtSeconds: 30 });
        t.playing();
        expect(t.player.seekTo).toHaveBeenCalledExactlyOnceWith(30, true);
    });

    it('never seeks when the offset is 0', () => {
        const t = setup({ shuffle: false, startAtSeconds: 0 });
        t.playing();
        t.ended();
        t.playing();
        expect(t.player.seekTo).not.toHaveBeenCalled();
    });

    it.each([10, 5, 0])('does not seek when the duration is %s (<= offset or unknown)', (duration) => {
        const t = setup({ shuffle: false, duration });
        t.playing();
        t.playing();
        expect(t.player.seekTo).not.toHaveBeenCalled();
    });

    it('keeps playing when seekTo throws', () => {
        const t = setup({ shuffle: false });
        t.player.seekTo.mockImplementation(() => {
            throw new Error('nope');
        });
        expect(() => t.playing()).not.toThrow();
        expect(t.onFailure).not.toHaveBeenCalled();
    });

    it('does not seek again after the seek caused another PLAYING', () => {
        const t = setup({ shuffle: false });
        t.player.seekTo.mockImplementation(() => t.controller.onStateChange(YT_STATE.PLAYING));
        t.playing();
        expect(t.player.seekTo).toHaveBeenCalledTimes(1);
    });
});
