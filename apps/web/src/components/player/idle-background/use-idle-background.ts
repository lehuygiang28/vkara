import { useCallback, useMemo, useState } from 'react';

import { resolveIdlePlaylistUrl } from './idle-playlist-source';
import { parsePlaylistId } from './playlist-url';

export function useIdleBackground(idle: boolean): {
    active: boolean;
    playlistUrl: string;
    onFailure: () => void;
} {
    const playlistUrl = resolveIdlePlaylistUrl();
    const listId = useMemo(() => parsePlaylistId(playlistUrl), [playlistUrl]);
    const [failedListId, setFailedListId] = useState<string | null>(null);
    const active = idle && listId !== null && failedListId !== listId;
    const onFailure = useCallback(() => setFailedListId(listId), [listId]);

    return { active, playlistUrl, onFailure };
}
