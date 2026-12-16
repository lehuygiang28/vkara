import { describe, expect, it } from 'vitest';

import { TV_APP_ROOT_KEY, TV_FOCUS_KEYS } from '@/lib/tv-spatial-nav';

// Focus keys as of 2bd9e2b, before the settings reorganization. Keys are only ever added.
const BASE_KEYS = {
    appRoot: TV_APP_ROOT_KEY,
    playerChrome: 'TV_PLAYER_CHROME',
    controlBar: 'TV_CONTROL_BAR',
    ctrlReplay: 'TV_CTRL_REPLAY',
    ctrlPlayPause: 'TV_CTRL_PLAY_PAUSE',
    ctrlNext: 'TV_CTRL_NEXT',
    ctrlSettings: 'TV_CTRL_SETTINGS',
    idleQr: 'TV_IDLE_QR',
    queuePanel: 'TV_QUEUE_PANEL',
    settingsPanel: 'TV_SETTINGS_PANEL',
    settingsClose: 'TV_SETTINGS_CLOSE',
    settingsQrToggle: 'TV_SETTINGS_QR_TOGGLE',
    settingsLocale: 'TV_SETTINGS_LOCALE',
    settingsLeave: 'TV_SETTINGS_LEAVE',
    settingsCloseRoom: 'TV_SETTINGS_CLOSE_ROOM',
    settingsLock: 'TV_SETTINGS_LOCK',
    settingsParticipants: 'TV_SETTINGS_PARTICIPANTS',
    lobby: 'TV_LOBBY',
    lobbyCreate: 'TV_LOBBY_CREATE',
    lobbySettings: 'TV_LOBBY_SETTINGS',
    lobbyJoin: 'TV_LOBBY_JOIN',
    lobbyPassword: 'TV_LOBBY_PASSWORD',
    nextUpPanel: 'TV_NEXT_UP_PANEL',
    nextUpPlayNext: 'TV_NEXT_UP_PLAY_NEXT',
    nextUpReplay: 'TV_NEXT_UP_REPLAY',
};

describe('TV focus keys', () => {
    it('keeps every existing key and value unchanged', () => {
        expect(TV_FOCUS_KEYS).toMatchObject(BASE_KEYS);
        expect(TV_APP_ROOT_KEY).toBe('TV_APP_ROOT');
        expect(TV_FOCUS_KEYS.lobbyCodeDigit(2)).toBe('TV_LOBBY_CODE_2');
        expect(TV_FOCUS_KEYS.queueItem('abc')).toBe('TV_QUEUE_abc');
    });

    it('only adds the More settings key', () => {
        const added = Object.keys(TV_FOCUS_KEYS).filter(
            (key) => !(key in BASE_KEYS) && key !== 'lobbyCodeDigit' && key !== 'queueItem',
        );
        expect(added).toEqual(['settingsMore']);
        expect(TV_FOCUS_KEYS.settingsMore).toBe('TV_SETTINGS_MORE');
        const values = Object.values(TV_FOCUS_KEYS).filter((value) => typeof value === 'string');
        expect(new Set(values).size).toBe(values.length);
    });
});
