'use client';

import { AppearanceSettingsInline } from '@/components/settings/appearance-settings-inline';
import { SettingsGroup, SettingsSection } from '@/components/settings/settings-section';
import { LayoutModePicker } from '@/components/layout-mode-picker';
import { useScopedI18n } from '@/locales/client';

/** Everyday settings for this device; technical ones live in the Advanced section. */
export function DeviceSettingsSection() {
    const tSections = useScopedI18n('settingsSections');

    return (
        <SettingsSection
            title={tSections('thisDevice')}
            hint={tSections('deviceHint')}
            scope="device"
            scopeLabel={tSections('scopeDevice')}
        >
            <SettingsGroup>
                <div className="px-4 py-3.5">
                    <LayoutModePicker id="selectLayoutMode" />
                </div>
                <AppearanceSettingsInline />
            </SettingsGroup>
        </SettingsSection>
    );
}
