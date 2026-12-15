'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import YouTube from 'react-youtube';

import { cn } from '@/lib/utils';

import { createIdlePlaylistController } from './idle-playlist-controller';
import { resolveIdlePlaylistUrl } from './idle-playlist-source';
import { parsePlaylistId } from './playlist-url';

/** Plays a muted YouTube playlist behind the idle screen. */
export function IdleBackgroundPlayer({
    playlistUrl = resolveIdlePlaylistUrl(),
    onFailure,
    className,
}: {
    playlistUrl?: string;
    onFailure?: () => void;
    className?: string;
}) {
    const listId = useMemo(() => parsePlaylistId(playlistUrl), [playlistUrl]);
    if (!listId) return null;

    return (
        <IdlePlaylist key={listId} listId={listId} onFailure={onFailure} className={className} />
    );
}

function IdlePlaylist({
    listId,
    onFailure,
    className,
}: {
    listId: string;
    onFailure?: () => void;
    className?: string;
}) {
    const [failed, setFailed] = useState(false);
    const onFailureRef = useRef(onFailure);
    const controller = useRef<ReturnType<typeof createIdlePlaylistController> | null>(null);

    useEffect(() => {
        onFailureRef.current = onFailure;
    }, [onFailure]);

    useEffect(() => {
        if (failed) return;

        const activeController = createIdlePlaylistController({
            onFailure: () => {
                setFailed(true);
                onFailureRef.current?.();
            },
        });
        controller.current = activeController;
        return () => {
            controller.current = null;
            activeController.dispose();
        };
    }, [failed]);

    if (failed) return null;

    const playerVars = {
        listType: 'playlist',
        list: listId,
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
                    className="h-full w-full [&>div]:h-full [&>div]:w-full [&_iframe]:pointer-events-none [&_iframe]:h-full [&_iframe]:w-full"
                    opts={{
                        width: '100%',
                        height: '100%',
                        host: 'https://www.youtube-nocookie.com',
                        playerVars,
                    }}
                    onReady={(event) => controller.current?.onReady(event.target)}
                    onStateChange={(event) => controller.current?.onStateChange(event.data)}
                    onError={(event) => controller.current?.onError(event.data)}
                />
            </div>
            <div className="absolute inset-0 bg-black/60" />
        </div>
    );
}
