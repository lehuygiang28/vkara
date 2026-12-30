'use client';

import { useScopedI18n } from '@/locales/client';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useSttAvailable } from '@/hooks/use-stt-available';
import { isWebSpeechRecognitionSupported } from '@/lib/speech-recognition';
import { useAppSettingsStore } from '@/store/appSettingsStore';

export function VoiceSearchSettingsRow() {
    const t = useScopedI18n('voiceSearchSettings');
    const { sttAvailable, checked } = useSttAvailable();
    const useServerSttVoiceSearch = useAppSettingsStore((state) => state.useServerSttVoiceSearch);
    const setUseServerSttVoiceSearch = useAppSettingsStore(
        (state) => state.setUseServerSttVoiceSearch,
    );

    if (!checked || !sttAvailable) {
        return null;
    }

    const webSpeechSupported = isWebSpeechRecognitionSupported();

    return (
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
            <div className="space-y-1">
                <Label htmlFor="use-server-stt-voice-search" className="text-sm font-medium">
                    {t('useServerStt')}
                </Label>
                <p className="text-xs text-muted-foreground">
                    {webSpeechSupported ? t('descriptionWithBrowser') : t('descriptionFallback')}
                </p>
                {!webSpeechSupported ? null : (
                    <p className="text-xs text-muted-foreground">{t('useServerSttHint')}</p>
                )}
            </div>
            <Switch
                id="use-server-stt-voice-search"
                checked={!webSpeechSupported || useServerSttVoiceSearch}
                disabled={!webSpeechSupported}
                onCheckedChange={setUseServerSttVoiceSearch}
            />
        </div>
    );
}