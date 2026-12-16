'use client';

import { AgentInviteSettings } from '@/components/settings/agent-invite-settings';
import { CollapsibleSettingsSection } from '@/components/settings/collapsible-settings-section';
import { ExperimentsSettingsSection } from '@/components/settings/experiments-settings-section';
import { IdleBackgroundSettings } from '@/components/settings/idle-background-settings';
import { SearchHistorySettingsRow } from '@/components/settings/search-history-settings-row';
import { SETTINGS_SECTION_STORAGE_KEYS } from '@/components/settings/settings-section-open';
import { useRoomShare } from '@/components/settings/use-room-share';
import { VoiceSearchSettingsRow } from '@/components/settings/voice-search-settings-row';
import { useScopedI18n } from '@/locales/client';

const GROUP_CLASS = 'divide-y divide-border overflow-hidden rounded-xl border bg-card empty:hidden';

/** Rarely changed and technical settings, last on the page and collapsed by default. */
export function AdvancedSettingsSections() {
    const { room, isHost } = useRoomShare();
    const tSections = useScopedI18n('settingsSections');
    const tRoom = useScopedI18n('roomSettings');

    return (
        <>
            {room && isHost ? (
                <CollapsibleSettingsSection
                    storageKey={SETTINGS_SECTION_STORAGE_KEYS.idleBackground}
                    title={tRoom('idleBackgroundTitle')}
                    hint={tSections('idleBackgroundHint')}
                    scope="room"
                    scopeLabel={tSections('scopeRoom')}
                >
                    <div className={GROUP_CLASS}>
                        <IdleBackgroundSettings key={room.id} settings={room.idleBackground} />
                    </div>
                </CollapsibleSettingsSection>
            ) : null}
            <CollapsibleSettingsSection
                storageKey={SETTINGS_SECTION_STORAGE_KEYS.advanced}
                title={tSections('advanced')}
                hint={tSections('advancedHint')}
            >
                <div className={GROUP_CLASS}>
                    <AgentInviteSettings />
                </div>
                <div className={GROUP_CLASS}>
                    <VoiceSearchSettingsRow />
                    <SearchHistorySettingsRow />
                </div>
                <ExperimentsSettingsSection />
            </CollapsibleSettingsSection>
        </>
    );
}
