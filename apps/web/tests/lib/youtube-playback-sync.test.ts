import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizePersistedRoom } from '@vkara/room';

import {
    acceptsYoutubePosition,
    applyPreferredPlaybackQuality,
    applyRoomPlaybackToPlayer,
    applySeekToPlayer,
    isYoutubePlayerUsable,
    loadTrackOnPlayer,
    clearPlaybackBroadcastSuppression,
    isPlayerActuallyPlaying,
    isYoutubeActivelyPlaying,
    isYoutubeExplicitlyPaused,
    isYoutubePlaybackIntentState,
    markServerPlaybackCommand,
    markLocalPlaybackCommand,
    markPlaybackCommandSent,
    receivePlaybackCommand,
    resetPlaybackSyncForTests,
    shouldSuppressPlaybackBroadcast,
} from '@/lib/youtube-playback-sync';

function mockPlayer(state: number): YT.Player {
    return {
        getPlayerState: () => state,
        playVideo: vi.fn(),
        pauseVideo: vi.fn(),
    } as unknown as YT.Player;
}

function receiveSeekEcho(commandId: string) {
    const room = normalizePersistedRoom({ id: 'room' });
    if (!room) throw new Error('expected a room');
    return receivePlaybackCommand({
        room: {
            ...room,
            playingNow: {
                id: 'video', title: 'Video', url: 'https://www.youtube.com/watch?v=video', type: 'video',
                duration: 60, duration_formatted: '1:00', uploadedAt: '', views: 0, channels: [], thumbnails: [],
            },
        },
        seen: null,
        message: {
            type: 'playbackSeeked', videoId: 'video', currentTime: 0, sender: 'tv',
            command: { commandId, roomId: room.id, videoId: 'video', playbackEpoch: 0, revision: 1, currentTime: 0, kind: 'seek' },
        },
    });
}

describe('loadTrackOnPlayer', () => {
    it('does not seek or load a detached player, even if its methods have not been cleared', () => {
        const player = {
            getIframe: () => null,
            seekTo: vi.fn(),
            loadVideoById: vi.fn(),
            cueVideoById: vi.fn(),
        } as unknown as YT.Player;

        applySeekToPlayer(player, 20);
        loadTrackOnPlayer(player, 'next-track', true);
        expect(isPlayerActuallyPlaying(player)).toBe(false);
        expect(player.seekTo).not.toHaveBeenCalled();
        expect(player.loadVideoById).not.toHaveBeenCalled();
        expect(player.cueVideoById).not.toHaveBeenCalled();
    });

    it('loads and plays when room intends play', () => {
        const player = {
            loadVideoById: vi.fn(),
            cueVideoById: vi.fn(),
        } as unknown as YT.Player;

        loadTrackOnPlayer(player, 'next-track', true);
        expect(player.loadVideoById).toHaveBeenCalledWith('next-track');
        expect(player.cueVideoById).not.toHaveBeenCalled();
    });

    it('cues without autoplay when room is paused', () => {
        const player = {
            loadVideoById: vi.fn(),
            cueVideoById: vi.fn(),
        } as unknown as YT.Player;

        loadTrackOnPlayer(player, 'next-track', false);
        expect(player.cueVideoById).toHaveBeenCalledWith('next-track');
        expect(player.loadVideoById).not.toHaveBeenCalled();
    });
});

describe('applyRoomPlaybackToPlayer', () => {
    beforeEach(() => {
        vi.stubGlobal('YT', {
            PlayerState: {
                UNSTARTED: -1,
                ENDED: 0,
                PLAYING: 1,
                PAUSED: 2,
                BUFFERING: 3,
                CUED: 5,
            },
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('starts playback when room is playing and embed is paused', () => {
        const player = mockPlayer(YT.PlayerState.PAUSED);
        applyRoomPlaybackToPlayer(player, true);
        expect(player.playVideo).toHaveBeenCalledTimes(1);
        expect(player.pauseVideo).not.toHaveBeenCalled();
    });

    it('pauses when room is paused and embed is playing', () => {
        const player = mockPlayer(YT.PlayerState.PLAYING);
        applyRoomPlaybackToPlayer(player, false);
        expect(player.pauseVideo).toHaveBeenCalledTimes(1);
        expect(player.playVideo).not.toHaveBeenCalled();
    });

    it('no-ops when iframe is detached', () => {
        const player = {
            getIframe: () => null,
            getPlayerState: () => YT.PlayerState.PLAYING,
            playVideo: vi.fn(),
            pauseVideo: vi.fn(),
        } as unknown as YT.Player;

        applyRoomPlaybackToPlayer(player, false);
        expect(player.pauseVideo).not.toHaveBeenCalled();
    });

    it('does not pause when embed is already paused', () => {
        const player = mockPlayer(YT.PlayerState.PAUSED);
        applyRoomPlaybackToPlayer(player, false);
        expect(player.pauseVideo).not.toHaveBeenCalled();
    });

    it('does not play when embed is already playing', () => {
        const player = mockPlayer(YT.PlayerState.PLAYING);
        applyRoomPlaybackToPlayer(player, true);
        expect(player.playVideo).not.toHaveBeenCalled();
    });

    it('does not play when embed is buffering and room is playing', () => {
        const player = mockPlayer(YT.PlayerState.BUFFERING);
        applyRoomPlaybackToPlayer(player, true);
        expect(player.playVideo).not.toHaveBeenCalled();
    });
});

describe('shouldSuppressPlaybackBroadcast', () => {
    beforeEach(() => {
        resetPlaybackSyncForTests();
    });

    it('suppresses echo feedback until explicitly cleared', () => {
        markServerPlaybackCommand();
        expect(shouldSuppressPlaybackBroadcast()).toBe(true);
        clearPlaybackBroadcastSuppression();
        expect(shouldSuppressPlaybackBroadcast()).toBe(false);
    });

    it('stays suppressed while a user seek is pending', () => {
        const id = markLocalPlaybackCommand('seek', 0, true);
        markPlaybackCommandSent(id);
        expect(shouldSuppressPlaybackBroadcast()).toBe(true);
        expect(receiveSeekEcho(id)).toMatchObject({ outcome: 'acknowledged' });
        expect(shouldSuppressPlaybackBroadcast()).toBe(false);
    });
});

describe('receivePlaybackCommand', () => {
    beforeEach(() => {
        resetPlaybackSyncForTests();
    });

    it.each(['', ' ', '0', '-1', '0.5', '01', '1e0', '0x1'])(
        'applies a seek with the local prefix but malformed sequence "%s"', (suffix) => {
            markLocalPlaybackCommand('seek', 0, true);
            const pending = markLocalPlaybackCommand('seek', 10, true);
            markPlaybackCommandSent(pending);
            const prefix = pending.slice(0, pending.lastIndexOf(':') + 1);
            expect(receiveSeekEcho(prefix + suffix)).toMatchObject({ outcome: 'apply' });
        },
    );

    it('applies an intervening remote seek and the subsequent local echo in server order', () => {
        const first = markLocalPlaybackCommand('seek', 0, true);
        markPlaybackCommandSent(first);
        const last = markLocalPlaybackCommand('seek', 0, true);
        markPlaybackCommandSent(last);
        expect(receiveSeekEcho(first)).toMatchObject({ outcome: 'superseded' });
        expect(receiveSeekEcho('remote')).toMatchObject({ outcome: 'apply' });
        expect(shouldSuppressPlaybackBroadcast()).toBe(true);
        expect(receiveSeekEcho(last)).toMatchObject({ outcome: 'apply' });
        expect(shouldSuppressPlaybackBroadcast()).toBe(false);
    });
});

it('keeps stale samples blocked until the player settles or the seek is superseded', () => {
    vi.useFakeTimers();
    try {
        const player = { getCurrentTime: () => 60, seekTo: vi.fn() } as unknown as YT.Player;
        applySeekToPlayer(player, 10);
        expect(acceptsYoutubePosition(player, 60)).toBe(false);
        vi.advanceTimersByTime(5000);
        expect(acceptsYoutubePosition(player, 65)).toBe(false);
        applySeekToPlayer(player, 70);
        expect(acceptsYoutubePosition(player, 70)).toBe(true);
        expect(acceptsYoutubePosition(player, 75)).toBe(true);
    } finally {
        resetPlaybackSyncForTests();
        vi.useRealTimers();
    }
});

describe('youtube player state helpers', () => {
    beforeEach(() => {
        vi.stubGlobal('YT', {
            PlayerState: {
                UNSTARTED: -1,
                ENDED: 0,
                PLAYING: 1,
                PAUSED: 2,
                BUFFERING: 3,
                CUED: 5,
            },
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('classifies active, paused, and intent states', () => {
        expect(isYoutubeActivelyPlaying(YT.PlayerState.PLAYING)).toBe(true);
        expect(isYoutubeActivelyPlaying(YT.PlayerState.BUFFERING)).toBe(true);
        expect(isYoutubeActivelyPlaying(YT.PlayerState.PAUSED)).toBe(false);

        expect(isYoutubeExplicitlyPaused(YT.PlayerState.PAUSED)).toBe(true);
        expect(isYoutubeExplicitlyPaused(YT.PlayerState.PLAYING)).toBe(false);

        expect(isYoutubePlaybackIntentState(YT.PlayerState.PLAYING)).toBe(true);
        expect(isYoutubePlaybackIntentState(YT.PlayerState.BUFFERING)).toBe(false);
    });

    it('isPlayerActuallyPlaying reflects playing and buffering', () => {
        const playing = mockPlayer(YT.PlayerState.PLAYING);
        const paused = mockPlayer(YT.PlayerState.PAUSED);

        expect(isPlayerActuallyPlaying(playing)).toBe(true);
        expect(isPlayerActuallyPlaying(paused)).toBe(false);
    });
});

describe('isYoutubePlayerUsable', () => {
    const containsMock = vi.fn();

    beforeEach(() => {
        vi.stubGlobal('document', {
            body: { contains: containsMock },
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        containsMock.mockReset();
    });

    it('rejects null and detached iframe players', () => {
        expect(isYoutubePlayerUsable(null)).toBe(false);

        const iframe = {} as HTMLIFrameElement;
        containsMock.mockReturnValue(false);
        const detached = {
            getIframe: () => iframe,
        } as unknown as YT.Player;
        expect(isYoutubePlayerUsable(detached)).toBe(false);
    });

    it('accepts players with iframe in the document', () => {
        const iframe = {} as HTMLIFrameElement;
        containsMock.mockReturnValue(true);

        const attached = {
            getIframe: () => iframe,
        } as unknown as YT.Player;
        expect(isYoutubePlayerUsable(attached)).toBe(true);
    });
});

describe('applyPreferredPlaybackQuality', () => {
    it('no-ops when setPlaybackQuality is missing', () => {
        const player = {} as YT.Player;
        expect(() => applyPreferredPlaybackQuality(player)).not.toThrow();
    });

    it('prefers highres when available', () => {
        const player = {
            getAvailableQualityLevels: () => ['medium', 'highres'],
            setPlaybackQuality: vi.fn(),
        } as unknown as YT.Player;

        applyPreferredPlaybackQuality(player);
        expect(player.setPlaybackQuality).toHaveBeenCalledWith('highres');
    });

    it('falls back to hd1080 when highres is unavailable', () => {
        const player = {
            getAvailableQualityLevels: () => ['medium', 'hd1080'],
            setPlaybackQuality: vi.fn(),
        } as unknown as YT.Player;

        applyPreferredPlaybackQuality(player);
        expect(player.setPlaybackQuality).toHaveBeenCalledWith('hd1080');
    });
});
