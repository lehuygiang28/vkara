import React from 'react';
import { Volume2, VolumeX } from 'lucide-react';

import { TvFocusable } from '@/components/pages/tv/tv-focusable';
import { tvDefaultFocusLeaf } from '@/lib/tv-focus-styles';
import { cn } from '@/lib/utils';

export const IDLE_SOUND_FOCUS_KEY = 'TV_IDLE_SOUND_TOGGLE';

const labels = {
    en: { on: 'Turn sound on', off: 'Turn sound off' },
    vi: { on: 'Bật âm thanh', off: 'Tắt âm thanh' },
};

export function IdleSoundToggle({ muted, onToggle, locale, focusKey, className }: {
    muted: boolean;
    onToggle: () => void;
    locale: 'en' | 'vi';
    focusKey?: string;
    className?: string;
}) {
    const label = labels[locale][muted ? 'on' : 'off'];
    const Icon = muted ? VolumeX : Volume2;
    const button = (
        <button
            type="button"
            aria-label={label}
            aria-pressed={!muted}
            tabIndex={focusKey ? -1 : undefined}
            onClick={onToggle}
            className={cn(
                'inline-flex size-[56px] cursor-pointer items-center justify-center rounded-xl border border-white/30 bg-black/80 text-white hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white',
                !focusKey && className,
            )}
        >
            <Icon className="size-6" aria-hidden="true" />
        </button>
    );

    if (!focusKey) return button;

    return (
        <TvFocusable
            focusKey={focusKey}
            accessibilityLabel={label}
            onEnterPress={onToggle}
            className={({ focused }) => tvDefaultFocusLeaf(focused, cn('rounded-xl', className))}
        >
            {button}
        </TvFocusable>
    );
}
