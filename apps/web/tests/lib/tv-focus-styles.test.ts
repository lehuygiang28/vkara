import { describe, expect, it } from 'vitest';

import {
    tvDefaultFocusLeaf,
    tvFocusShellRect,
    tvLobbyButton,
    tvQueueMetaLine,
    tvQueueThumbFrame,
    tvQueueTitle,
    tvSettingsCloseButton,
    tvSettingsIconPlate,
    tvSettingsLabel,
    tvSettingsRow,
    tvSettingsSegment,
    tvTransportButton,
    tvTransportIconClass,
} from '@/lib/tv-focus-styles';

describe('tv focus styles', () => {
    it('styles transport controls for focus and variant', () => {
        expect(tvTransportButton(true, 'primary')).toContain('tv-transport-btn--focused');
        expect(tvTransportButton(false, 'secondary')).toContain('tv-transport-btn--secondary');
        expect(tvTransportIconClass({ filled: true })).toContain('tv-transport-btn__icon--filled');
    });

    it('styles queue cards, titles, and thumbnails for focus and now-playing state', () => {
        expect(tvFocusShellRect(true)).toContain('bg-white/90');
        expect(tvFocusShellRect(false)).toContain('bg-white/15');
        expect(tvQueueThumbFrame(false, true)).toContain('ring-red-500/80');
        expect(tvQueueThumbFrame(true, false)).not.toContain('ring-red-500/80');
        expect(tvQueueTitle(true)).toContain('text-zinc-900');
        expect(tvQueueMetaLine(false)).toContain('text-zinc-400');
        expect(tvDefaultFocusLeaf(true)).toContain('border-[#3ea6ff]');
    });

    it('styles settings rows, labels, and lobby actions', () => {
        expect(tvSettingsRow(true, { destructive: true })).toContain('bg-red-600');
        expect(tvSettingsRow(false, { selected: true })).toContain('bg-white/28');
        expect(tvSettingsRow(false, { destructive: true })).toContain('text-red-200');
        expect(tvSettingsLabel(false, { destructive: true })).toContain('text-red-200');
        expect(tvSettingsIconPlate(true)).toContain('bg-black/25');
        expect(tvSettingsSegment(true, true)).toContain('justify-center');
        expect(tvSettingsCloseButton(true)).toContain('justify-center');
        expect(tvLobbyButton(true, 'primary')).toContain('bg-[#3ea6ff]');
        expect(tvLobbyButton(false, 'secondary')).toContain('bg-zinc-700/70');
        expect(tvLobbyButton(true, 'ghost')).toContain('bg-[#3ea6ff]/30');
    });
});