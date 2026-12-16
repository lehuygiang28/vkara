'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import YouTube from 'react-youtube';

import { cn } from '@/lib/utils';

import { createIdlePlaylistController } from './idle-playlist-controller';
import { idleSourceKey, normalizeIdleSource, type IdleSource } from './idle-source';
import { readIdlePlaybackOptions } from './idle-playback-options';

const RETRY_INPUT = ['keydown', 'pointerdown', 'pointermove', 'touchstart', 'wheel'];

export function IdleBackgroundPlayer({
    source,
    onFailure,
    onPlaying,
    muted = true,
    shuffle: shuffleProp,
    startAtSeconds: startAtSecondsProp,
    className,
}: {
    source: IdleSource | null | undefined;
    onFailure?: () => void;
    onPlaying?: () => void;
    muted?: boolean;
    shuffle?: boolean;
    startAtSeconds?: number;
    className?: string;
}) {
    const normalized = useMemo(() => normalizeIdleSource(source), [source]);
    const roomOptions = readIdlePlaybackOptions();
    const shuffle = shuffleProp ?? roomOptions.shuffle;
    const startAtSeconds = startAtSecondsProp ?? roomOptions.startAtSeconds;
    if (!normalized) return null;

    return (
        <IdlePlaylist
            key={idleSourceKey(normalized) + '|' + shuffle + '|' + startAtSeconds}
            shuffle={shuffle}
            startAtSeconds={startAtSeconds}
            source={normalized}
            onFailure={onFailure}
            onPlaying={onPlaying}
            muted={muted}
            className={className}
        />
    );
}

function IdlePlaylist({
    source,
    shuffle,
    startAtSeconds,
    onFailure,
    onPlaying,
    muted,
    className,
}: {
    source: IdleSource;
    onFailure?: () => void;
    onPlaying?: () => void;
    muted: boolean;
    shuffle: boolean;
    startAtSeconds: number;
    className?: string;
}) {
    const [failed, setFailed] = useState(false);
    const callbacks = useRef({ onFailure, onPlaying });
    const controller = useRef<ReturnType<typeof createIdlePlaylistController> | null>(null);
    const syncRetry = useRef<(() => void) | null>(null);

    useEffect(() => {
        callbacks.current = { onFailure, onPlaying };
    }, [onFailure, onPlaying]);

    useEffect(() => {
        if (failed) return;

        const activeController = createIdlePlaylistController({
            shuffle,
            startAtSeconds,
            onFailure: () => {
                setFailed(true);
                callbacks.current.onFailure?.();
            },
            onPlaying: () => callbacks.current.onPlaying?.(),
        });
        controller.current = activeController;

        const options = { capture: true, passive: true };
        let listening = false;
        function retry() {
            activeController.retryUnmute();
            sync();
        }
        function sync() {
            const pending = activeController.isUnmutePending();
            if (listening === pending) return;
            listening = pending;
            for (const type of RETRY_INPUT) {
                if (pending) window.addEventListener(type, retry, options);
                else window.removeEventListener(type, retry, options);
            }
        }
        syncRetry.current = sync;
        return () => {
            controller.current = null;
            syncRetry.current = null;
            activeController.dispose();
            sync();
        };
    }, [failed, shuffle, startAtSeconds]);

    useEffect(() => {
        controller.current?.setMuted(muted);
        syncRetry.current?.();
    }, [failed, muted]);

    if (failed) return null;

    const videoProps = source.type === 'videos' ? { videoId: source.videoIds[0] } : {};
    const playerVars = {
        ...(source.type === 'playlist'
            ? { listType: 'playlist', list: source.listId }
            : { playlist: source.videoIds.slice(source.videoIds.length === 1 ? 0 : 1).join(',') }),
        autoplay: 1,
        mute: 1,
        controls: 0,
        disablekb: 1,
        playsinline: 1,
        loop: 1,
        modestbranding: 1,
        rel: 0,
        iv_load_policy: 3,
        fs: 0,
        origin: typeof window === 'undefined' ? undefined : window.location.origin,
    } as const;

    return (
        <div
            data-testid="idle-background-player"
            aria-hidden
            inert
            className={cn('pointer-events-none absolute inset-0 overflow-hidden', className)}
        >
            <div className="h-full w-full">
                <YouTube
                    {...videoProps}
                    className="h-full w-full [&>div]:h-full [&>div]:w-full [&_iframe]:pointer-events-none [&_iframe]:h-full [&_iframe]:w-full"
                    opts={{
                        width: '100%',
                        height: '100%',
                        host: 'https://www.youtube-nocookie.com',
                        playerVars,
                    }}
                    onReady={(event) => {
                        controller.current?.onReady(event.target);
                        syncRetry.current?.();
                    }}
                    onStateChange={(event) => {
                        controller.current?.onStateChange(event.data);
                        syncRetry.current?.();
                    }}
                    onError={(event) => {
                        controller.current?.onError(event.data);
                        syncRetry.current?.();
                    }}
                />
            </div>
            <div className="absolute inset-0 bg-black/60" />
        </div>
    );
}
