import { describe, expect, it, vi } from 'vitest';

const spatial = vi.hoisted(() => ({
    init: vi.fn(),
    setKeyMap: vi.fn(),
    setFocus: vi.fn(),
}));

vi.mock('@noriginmedia/norigin-spatial-navigation-core', () => spatial);

import {
    ensureTvSpatialNavInit,
    isTvBackKey,
    isTvExitKey,
    isTvMediaActionKey,
    isTvNavigationKey,
    isTvRevealKey,
    resolveTvRemoteKey,
    tryExitTizenApp,
    seedTvFocus,
} from '@/lib/tv-spatial-nav';

function fakeKeyEvent(partial: {
    key?: string;
    keyCode?: number;
    which?: number;
}): Pick<KeyboardEvent, 'key'> & { keyCode?: number; which?: number } {
    return {
        key: partial.key ?? '',
        keyCode: partial.keyCode,
        which: partial.which,
    };
}

describe('resolveTvRemoteKey', () => {
    it('maps Tizen Back keyCode 10009 even when key is Unidentified', () => {
        expect(resolveTvRemoteKey(fakeKeyEvent({ key: 'Unidentified', keyCode: 10009 }))).toBe(
            'Back',
        );
    });

    it('prefers keyCode over a conflicting key string', () => {
        expect(resolveTvRemoteKey(fakeKeyEvent({ key: 'Escape', keyCode: 10009 }))).toBe('Back');
    });

    it('falls back to event.key for desktop Escape', () => {
        expect(resolveTvRemoteKey(fakeKeyEvent({ key: 'Escape', keyCode: 27 }))).toBe('Escape');
    });

    it('maps media keyCodes to canonical names', () => {
        expect(resolveTvRemoteKey(fakeKeyEvent({ key: 'Unidentified', keyCode: 10252 }))).toBe(
            'MediaPlayPause',
        );
        expect(resolveTvRemoteKey(fakeKeyEvent({ keyCode: 415 }))).toBe('MediaPlay');
        expect(resolveTvRemoteKey(fakeKeyEvent({ keyCode: 19 }))).toBe('MediaPause');
        expect(resolveTvRemoteKey(fakeKeyEvent({ keyCode: 413 }))).toBe('MediaStop');
        expect(resolveTvRemoteKey(fakeKeyEvent({ keyCode: 10233 }))).toBe('MediaTrackNext');
        expect(resolveTvRemoteKey(fakeKeyEvent({ keyCode: 10232 }))).toBe('MediaTrackPrevious');
        expect(resolveTvRemoteKey(fakeKeyEvent({ keyCode: 412 }))).toBe('MediaRewind');
        expect(resolveTvRemoteKey(fakeKeyEvent({ keyCode: 417 }))).toBe('MediaFastForward');
    });

    it('maps Exit long-press keyCode', () => {
        expect(resolveTvRemoteKey(fakeKeyEvent({ key: 'Unidentified', keyCode: 10182 }))).toBe(
            'Exit',
        );
    });

    it('passes through unknown keys', () => {
        expect(resolveTvRemoteKey(fakeKeyEvent({ key: 'a', keyCode: 65 }))).toBe('a');
    });

    it('maps volume and channel remote keys', () => {
        expect(resolveTvRemoteKey(fakeKeyEvent({ keyCode: 427 }))).toBe('ChannelUp');
        expect(isTvRevealKey('ChannelDown')).toBe(true);
        expect(isTvRevealKey(fakeKeyEvent({ keyCode: 449 }))).toBe(true);
    });
});

it('classifies remote key names and falls back to legacy which codes', () => {
    expect(resolveTvRemoteKey(fakeKeyEvent({ key: 'Unidentified', keyCode: 0, which: 13 }))).toBe(
        'Enter',
    );
    expect(resolveTvRemoteKey(fakeKeyEvent({ key: 'Unidentified' }))).toBe('Unidentified');
    expect(resolveTvRemoteKey(fakeKeyEvent({}))).toBe('');
    expect(isTvRevealKey('ArrowDown')).toBe(true);
    expect(isTvExitKey('Exit')).toBe(true);
    expect(isTvMediaActionKey('MediaStop')).toBe(true);
    expect(isTvNavigationKey('MediaStop')).toBe(false);
});

it('seeds spatial focus on the requested key', () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        cb(0);
        return 0;
    });
    spatial.setFocus.mockImplementation(() => undefined);

    seedTvFocus('settings');

    expect(spatial.setFocus).toHaveBeenCalledWith('settings');
    vi.unstubAllGlobals();
});

it('handles Tizen exit when the widget API is or is not available', () => {
    expect(tryExitTizenApp()).toBe(false);
    try {
        vi.stubGlobal('window', {});
        expect(tryExitTizenApp()).toBe(false);

        const exit = vi.fn();
        vi.stubGlobal('window', {
            tizen: {
                application: {
                    getCurrentApplication: () => ({
                        exit,
                    }),
                },
            },
        });
        expect(tryExitTizenApp()).toBe(true);
        expect(exit).toHaveBeenCalledOnce();

        exit.mockImplementation(() => {
            throw new Error('widget is already closing');
        });
        expect(tryExitTizenApp()).toBe(false);
    } finally {
        vi.unstubAllGlobals();
    }
});

it('initializes spatial navigation in the browser', () => {
    vi.stubGlobal('window', {});
    ensureTvSpatialNavInit();
    expect(spatial.init).toHaveBeenCalledWith({
        debug: false,
        visualDebug: false,
        distanceCalculationMethod: 'center',
        throttle: 100,
    });
    expect(spatial.setKeyMap).toHaveBeenCalledWith({
        left: ['ArrowLeft', 37],
        right: ['ArrowRight', 39],
        up: ['ArrowUp', 38],
        down: ['ArrowDown', 40],
        enter: ['Enter', 13],
    });
    vi.unstubAllGlobals();
});

describe('isTvBackKey / isTvExitKey', () => {
    it('recognizes Back via keyCode 10009', () => {
        expect(isTvBackKey(fakeKeyEvent({ key: 'Unidentified', keyCode: 10009 }))).toBe(true);
    });

    it('still recognizes Escape / Backspace / BrowserBack by name', () => {
        expect(isTvBackKey(fakeKeyEvent({ key: 'Escape' }))).toBe(true);
        expect(isTvBackKey(fakeKeyEvent({ key: 'Backspace' }))).toBe(true);
        expect(isTvBackKey(fakeKeyEvent({ key: 'BrowserBack' }))).toBe(true);
        expect(isTvBackKey('Back')).toBe(true);
    });

    it('treats Exit as exit, not back', () => {
        const exitEvt = fakeKeyEvent({ key: 'Unidentified', keyCode: 10182 });
        expect(isTvExitKey(exitEvt)).toBe(true);
        expect(isTvBackKey(exitEvt)).toBe(false);
    });
});

describe('isTvMediaActionKey / isTvRevealKey / isTvNavigationKey', () => {
    it('recognizes media actions via keyCode', () => {
        expect(isTvMediaActionKey(fakeKeyEvent({ keyCode: 10252 }))).toBe(true);
        expect(isTvMediaActionKey(fakeKeyEvent({ keyCode: 412 }))).toBe(true);
        expect(isTvRevealKey(fakeKeyEvent({ keyCode: 10252 }))).toBe(true);
    });

    it('recognizes D-pad via keyCode', () => {
        expect(isTvNavigationKey(fakeKeyEvent({ key: 'Unidentified', keyCode: 37 }))).toBe(true);
        expect(isTvNavigationKey(fakeKeyEvent({ keyCode: 13 }))).toBe(true);
    });

    it('does not treat letter keys as TV media/back', () => {
        expect(isTvMediaActionKey(fakeKeyEvent({ key: 'm', keyCode: 77 }))).toBe(false);
        expect(isTvBackKey(fakeKeyEvent({ key: 'm', keyCode: 77 }))).toBe(false);
    });
});
