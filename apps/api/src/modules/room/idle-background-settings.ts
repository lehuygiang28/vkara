import { ErrorCode, RoomError, type IdleBackgroundSettings } from '@vkara/room';
import { idleBackgroundSettingsSchema } from '@vkara/validators/ws/client-message';
import { parseIdlePlaylistUrl } from '../idle-playlist';

export function validateIdleBackgroundSettings(
    settings: unknown,
    current?: IdleBackgroundSettings,
): IdleBackgroundSettings | undefined {
    const parsed = idleBackgroundSettingsSchema.safeParse(settings);
    if (!parsed.success) {
        const [issue] = parsed.error.issues;
        const field = issue?.path.join('.');
        const detail = issue?.message ?? 'Invalid settings';
        throw new RoomError(
            ErrorCode.INVALID_MESSAGE,
            `${field || 'Idle background settings'}: ${detail}`,
        );
    }

    const { playlistUrl, enabled, defaultMuted, autoHideMinutes } = parsed.data;
    const url = playlistUrl?.trim();
    if (url && url.length > 500) {
        throw new RoomError(
            ErrorCode.INVALID_MESSAGE,
            'playlistUrl must be at most 500 characters',
        );
    }
    const playlist = url ? parseIdlePlaylistUrl(url) : null;
    if (url && !playlist) {
        throw new RoomError(ErrorCode.INVALID_MESSAGE, 'Invalid idle background playlistUrl');
    }

    const next = { ...current };
    if (playlistUrl !== undefined) {
        if (url && playlist) {
            next.playlistUrl = url;
            next.playlist = playlist;
        } else {
            delete next.playlistUrl;
            delete next.playlist;
        }
    }
    if (enabled === null) delete next.enabled;
    else if (enabled !== undefined) next.enabled = enabled;
    if (defaultMuted === null) delete next.defaultMuted;
    else if (defaultMuted !== undefined) next.defaultMuted = defaultMuted;
    if (autoHideMinutes === null) delete next.autoHideMinutes;
    else if (autoHideMinutes !== undefined) next.autoHideMinutes = autoHideMinutes;
    return Object.keys(next).length ? next : undefined;
}
