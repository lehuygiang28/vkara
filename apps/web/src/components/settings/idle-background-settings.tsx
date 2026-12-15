'use client';

import { useEffect, useId, useRef } from 'react';

import type { IdleBackgroundSettings as RoomIdleSettings, RawClientMessage } from '@vkara/room';
import { SettingsRow } from '@/components/settings/settings-row';
import { SettingsBlock, SettingsSubheader } from '@/components/settings/settings-section';
import { IDLE_OVERLAY_AUTO_HIDE_MS } from '@/components/player/idle-background/use-idle-overlay-auto-hide';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/hooks/use-toast';
import { useScopedI18n } from '@/locales/client';
import { useWebSocket } from '@/providers/websocket-provider';
import { useWebSocketStore } from '@/store/websocketStore';

type SettingsPatch = Extract<RawClientMessage, { type: 'setIdleBackgroundSettings' }>['settings'];
const ERROR_RESPONSE_WINDOW_MS = 30_000;

export function IdleBackgroundSettings({ settings }: { settings?: RoomIdleSettings }) {
    const t = useScopedI18n('roomSettings');
    const id = useId();
    const { ensureConnectedAndSend } = useWebSocket();
    const recentRequests = useRef(new Map<string, number>());
    const errorTitle = t('idleBackgroundSaveError');

    useEffect(() => {
        const requests = recentRequests.current;
        return useWebSocketStore.subscribe(({ lastMessage }, previous) => {
            if (lastMessage === previous.lastMessage || lastMessage?.type !== 'errorWithCode')
                return;
            const { requestId, message } = lastMessage;
            if (!requestId) return;
            const expiresAt = requests.get(requestId);
            requests.delete(requestId);
            if (expiresAt !== undefined && Date.now() < expiresAt) {
                toast({ title: errorTitle, description: message, variant: 'destructive' });
            }
        });
    }, [errorTitle]);

    function send(settings: SettingsPatch) {
        const requestId = ensureConnectedAndSend({ type: 'setIdleBackgroundSettings', settings });
        if (!requestId) {
            toast({ title: errorTitle, variant: 'destructive' });
            return;
        }
        const now = Date.now();
        for (const [id, expiresAt] of recentRequests.current) {
            if (expiresAt <= now) recentRequests.current.delete(id);
        }
        recentRequests.current.set(requestId, now + ERROR_RESPONSE_WINDOW_MS);
    }

    const playlistUrl = settings?.playlistUrl ?? '';
    const autoHideMinutes = settings?.autoHideMinutes ?? IDLE_OVERLAY_AUTO_HIDE_MS / 60_000;

    return (
        <>
            <SettingsSubheader>{t('idleBackgroundTitle')}</SettingsSubheader>
            <SettingsRow
                label={t('idleBackgroundEnabled')}
                htmlFor={`${id}-enabled`}
                control={
                    <Switch
                        id={`${id}-enabled`}
                        checked={settings?.enabled ?? true}
                        onCheckedChange={(enabled) => send({ enabled })}
                    />
                }
            />
            <SettingsRow
                label={t('idleBackgroundDefaultMuted')}
                htmlFor={`${id}-muted`}
                control={
                    <Switch
                        id={`${id}-muted`}
                        checked={settings?.defaultMuted ?? true}
                        onCheckedChange={(defaultMuted) => send({ defaultMuted })}
                    />
                }
            />
            <SettingsBlock>
                <form
                    key={playlistUrl}
                    className="space-y-2"
                    onSubmit={(event) => {
                        event.preventDefault();
                        const url = String(
                            new FormData(event.currentTarget).get('playlistUrl') ?? '',
                        ).trim();
                        send({ playlistUrl: url || null });
                    }}
                >
                    <Label htmlFor={`${id}-playlist`}>{t('idleBackgroundPlaylistUrl')}</Label>
                    <Input
                        id={`${id}-playlist`}
                        name="playlistUrl"
                        defaultValue={playlistUrl}
                        maxLength={500}
                    />
                    <div className="flex flex-wrap gap-2">
                        <Button
                            type="submit"
                            size="sm"
                            aria-label={t('idleBackgroundSavePlaylist')}
                        >
                            {t('idleBackgroundSave')}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={(event) => {
                                event.currentTarget.form?.reset();
                                send({ playlistUrl: null });
                            }}
                        >
                            {t('idleBackgroundUseServerDefault')}
                        </Button>
                    </div>
                </form>
                <form
                    key={autoHideMinutes}
                    className="space-y-2"
                    onSubmit={(event) => {
                        event.preventDefault();
                        const minutes = Number(
                            new FormData(event.currentTarget).get('autoHideMinutes'),
                        );
                        if (Number.isInteger(minutes) && minutes >= 1 && minutes <= 60) {
                            send({ autoHideMinutes: minutes });
                        }
                    }}
                >
                    <Label htmlFor={`${id}-timeout`}>{t('idleBackgroundAutoHideMinutes')}</Label>
                    <Input
                        id={`${id}-timeout`}
                        name="autoHideMinutes"
                        type="number"
                        defaultValue={autoHideMinutes}
                        min={1}
                        max={60}
                        step={1}
                        required
                    />
                    <div className="flex flex-wrap gap-2">
                        <Button
                            type="submit"
                            size="sm"
                            aria-label={t('idleBackgroundSaveAutoHide')}
                        >
                            {t('idleBackgroundSave')}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={(event) => {
                                event.currentTarget.form?.reset();
                                send({ autoHideMinutes: null });
                            }}
                        >
                            {t('idleBackgroundResetAutoHide')}
                        </Button>
                    </div>
                </form>
            </SettingsBlock>
        </>
    );
}
