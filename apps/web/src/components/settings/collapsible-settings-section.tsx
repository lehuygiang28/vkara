'use client';

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

import { ScopeBadge } from '@/components/settings/scope-badge';
import {
    useSettingsSectionOpen,
    type SettingsSectionStorageKey,
} from '@/components/settings/settings-section-open';
import { cn } from '@/lib/utils';

type CollapsibleSettingsSectionProps = {
    storageKey: SettingsSectionStorageKey;
    title: string;
    hint?: string;
    scope?: 'device' | 'room';
    scopeLabel?: string;
    children: ReactNode;
};

/**
 * A settings section whose body is collapsed by default. The body stays mounted while
 * collapsed so its settings keep their effects; the whole section hides when it has no content.
 */
export function CollapsibleSettingsSection({
    storageKey,
    title,
    hint,
    scope,
    scopeLabel,
    children,
}: CollapsibleSettingsSectionProps) {
    const [open, setOpen] = useSettingsSectionOpen(storageKey);
    const contentId = useId();
    const contentRef = useRef<HTMLDivElement>(null);
    const [hasContent, setHasContent] = useState(true);

    useLayoutEffect(() => {
        const content = contentRef.current;
        if (!content) return;
        const sync = () => setHasContent(content.textContent?.trim() !== '');
        sync();
        const observer = new MutationObserver(sync);
        observer.observe(content, { childList: true, subtree: true, characterData: true });
        return () => observer.disconnect();
    }, []);

    return (
        <section className="space-y-2" hidden={!hasContent} data-settings-section={storageKey}>
            <div className="space-y-1 px-1">
                <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        <button
                            type="button"
                            aria-expanded={open}
                            aria-controls={contentId}
                            onClick={() => setOpen(!open)}
                            className="inline-flex items-center gap-1.5 rounded-sm uppercase hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                            {title}
                            <ChevronDown
                                className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')}
                                aria-hidden
                            />
                        </button>
                    </h2>
                    {scope && scopeLabel ? <ScopeBadge scope={scope} label={scopeLabel} /> : null}
                </div>
                {hint ? (
                    <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>
                ) : null}
            </div>
            <div id={contentId} ref={contentRef} hidden={!open} className="space-y-4">
                {children}
            </div>
        </section>
    );
}
