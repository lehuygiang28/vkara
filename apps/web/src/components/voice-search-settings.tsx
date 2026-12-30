'use client';

import { useScopedI18n } from '@/locales/client';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useSttAvailable } from '@/hooks/use-stt-available';
import { useAppSettingsStore } from '@/store/appSettingsStore';

export function VoiceSearchSettings() {
    const t = useScopedI18n('voiceSearchSettings');
    const { sttAvailable, checked } = useSttAvailable();
    const useServerSttVoiceSearch = useAppSettingsStore((state) => state.useServerSttVoiceSearch);
    const setUseServerSttVoiceSearch = useAppSettingsStore(
        (state) => state.setUseServerSttVoiceSearch,
    );

    if (!checked || !sttAvailable) {
        return null;
    }

    return (
        <section className="space-y-4">
            <div>
                <h2 className="text-lg font-semibold">{t('title')}</h2>
                <p className="text-sm text-muted-foreground">{t('descriptionWithBrowser')}</p>
            </div>
            <div className="flex items-center justify-between gap-3">
                <div className="space-y-1">
                    <Label htmlFor="use-server-stt-voice-search">{t('useServerStt')}</Label>
                    <p className="text-xs text-muted-foreground">{t('useServerSttHint')}</p>
                </div>
                <Switch
                    id="use-server-stt-voice-search"
                    checked={useServerSttVoiceSearch}
                    onCheckedChange={setUseServerSttVoiceSearch}
                />
            </div>
        </section>
    );
}