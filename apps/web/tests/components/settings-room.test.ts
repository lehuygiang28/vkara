// @vitest-environment happy-dom
import React, { act, createElement as h, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { createTestRoom } from '../../../../packages/room/tests/fixtures/room';
import { AgentInviteSettings } from '@/components/settings/agent-invite-settings';
import { RoomSettingsSection } from '@/components/settings/room-settings-section';
import { ParticipantsPanel } from '@/components/room/participants-panel';
import { TooltipProvider } from '@/components/ui/tooltip';
import { TooltipButton } from '@/components/tooltip-button';
import { useRoomRejoinSecretStore } from '@/store/roomRejoinSecretStore';
import { useRoomSettingsStore } from '@/store/roomSettingsStore';
import * as deviceLabel from '@/lib/device-label';

const hostRoom = () => createTestRoom({ id: '1234', hostDeviceId: 'host' });
let room: ReturnType<typeof hostRoom> | undefined;
let participantId: string;
let status: string;
const send = vi.fn(), toast = vi.fn(), copy = vi.fn(), mint = vi.fn(), join = vi.fn();
let code: string;
vi.mock('@/store/youtubeStore', () => ({ useYouTubeStore: (select: (state: { room: typeof room; participantId: string }) => unknown) => select({ room, participantId }) }));
vi.mock('@/providers/websocket-provider', () => ({ useWebSocket: () => ({ ensureConnectedAndSend: send, connectionStatus: status }) }));
vi.mock('@/hooks/use-join-room', () => ({ useJoinRoom: () => ({ joinRoom: join, joinRoomId: code, joinRoomPassword: '' }) }));
vi.mock('@/locales/client', () => ({ useI18n: () => (k: string) => k, useScopedI18n: () => (k: string) => k, useCurrentLocale: () => 'en' }));
vi.mock('@/hooks/use-toast', () => ({ toast: (value: unknown) => toast(value) }));
vi.mock('@/lib/mint-join-token-from-ws', () => ({ mintJoinTokenFromWs: () => mint() }));
vi.mock('@/lib/copy-text-to-clipboard', () => ({ copyTextToClipboard: (text: string) => copy(text) }));
vi.mock('react-qrcode-logo', () => ({ QRCode: ({ value }: { value: string }) => h('output', null, value) }));

let root: Root;
beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    copy.mockResolvedValue(true);
    mint.mockResolvedValue('test-ticket');
    room = hostRoom(); participantId = 'host'; status = 'OPEN'; code = '';
    useRoomRejoinSecretStore.getState().resetForTests();
    useRoomSettingsStore.setState({ roomPassword: '', showPassword: false });
    root = createRoot(document.body.appendChild(document.createElement('main')));
});
afterEach(() => {
    act(() => root.unmount()); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});
async function render(isRemoteLayout = false) {
    await act(async () => root.render(h(TooltipProvider, null, h(Fragment, null, h(RoomSettingsSection, { isRemoteLayout }), h(AgentInviteSettings)))));
}
function button(label: string) {
    const el = [...document.querySelectorAll('button')].find(b => b.textContent === label || b.getAttribute('aria-label') === label);
    if (!el) throw new Error(`Missing button: ${label}`);
    return el;
}
async function click(label: string) { await act(async () => button(label).click()); }

it('keeps an icon-only action named and executes it immediately outside confirmation mode', async () => {
    const onConfirm = vi.fn();
    act(() => root.render(h(TooltipProvider, null, h(TooltipButton, { iconOnly: true, icon: h('svg'), buttonText: 'Show invite', tooltipContent: 'Show invite', variant: 'outline', onConfirm }))));
    await click('Show invite'); expect(onConfirm).toHaveBeenCalledOnce(); expect(document.querySelector('[role=dialog]')).toBeNull();
});

it('saves a trimmed nickname with Enter and restores the device label when cleared', async () => {
    vi.spyOn(deviceLabel, 'getDeviceLabel').mockReturnValue('Lobby TV');
    await render();
    const field = document.querySelector<HTMLInputElement>('#device-display-name');
    if (!field) throw new Error('Missing nickname field');
    expect(field.placeholder).toBe('Lobby TV');
    function enter(value: string) {
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value);
            field?.dispatchEvent(new Event('input', { bubbles: true }));
        });
    }
    enter('  Singer  ');
    act(() => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(field.value).toBe('Singer'); expect(send).toHaveBeenLastCalledWith({ type: 'setDisplayName', displayName: 'Singer' });
    enter(''); await click('saveDisplayName'); expect(send).toHaveBeenLastCalledWith({ type: 'setDisplayName', displayName: 'Lobby TV' });
});

it('locks and unlocks as a host, while the TV participant list is read-only', async () => {
    const member = { deviceId: 'remote', displayName: 'Remote', role: 'member' as const, joinedAt: 2, lastSeen: 2, connectionIds: ['ws'], isTvConnection: false, isAgent: false };
    const participants = { remote: member, host: { ...member, deviceId: 'host', role: 'host' as const, displayName: 'TV', isTvConnection: true } };
    room = createTestRoom({ id: '1234', hostDeviceId: 'host', participants });
    await render(); await click('lockRoom'); expect(send).toHaveBeenLastCalledWith({ type: 'lockRoom' });
    room = { ...room, locked: true }; await render(); await click('unlockRoom'); expect(send).toHaveBeenLastCalledWith({ type: 'unlockRoom' });
    act(() => root.render(h(ParticipantsPanel, { participants, hostDeviceId: 'host', variant: 'tv' })));
    expect(document.querySelectorAll('li')).toHaveLength(2); expect(document.querySelector('button')).toBeNull();
});

it('reveals the saved password and copies the displayed URL and password-backed agent invite', async () => {
    useRoomRejoinSecretStore.setState({ secrets: { '1234': 'karaoke' } });
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await render();
    const field = document.querySelector<HTMLInputElement>('#room-password');
    expect(field?.type).toBe('password');
    await click('Show password'); expect(field?.value).toBe('karaoke');
    await click('Hide password'); expect(field?.type).toBe('password');
    await click('Copy password'); expect(write).toHaveBeenLastCalledWith('karaoke');
    await click('Copy URL');
    const url = document.querySelector<HTMLInputElement>('#shareable-url')?.value;
    expect(url).toContain('1234'); expect(write).toHaveBeenLastCalledWith(url);
    await click('copyAgentInstructions'); expect(copy).toHaveBeenCalledWith(expect.stringContaining('karaoke'));
    expect(mint).not.toHaveBeenCalled();
});

it('waits for a host ticket, reports clipboard failure and allows retry', async () => {
    const { promise, resolve } = Promise.withResolvers<string>();
    mint.mockReturnValueOnce(promise);
    await render(); expect(button('copyAgentInstructions').disabled).toBe(true);
    await act(async () => resolve('fresh-ticket'));
    copy.mockResolvedValueOnce(false);
    await click('copyAgentInstructions');
    expect(copy).toHaveBeenCalledWith(expect.stringContaining('fresh-ticket'));
    expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ variant: 'destructive' }));
    await click('copyAgentInstructions');
    expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'copyAgentInstructionsSuccess' }));
});

it('does not share credentials after a failed mint or as a guest', async () => {
    mint.mockResolvedValueOnce(undefined); await render(); await click('copyAgentInstructions');
    expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'copyAgentInstructionsFailed' }));
    participantId = 'guest'; await render(); await click('copyAgentInstructions');
    expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'copyAgentInstructionsHostOnly' }));
    expect(copy).not.toHaveBeenCalled(); expect(document.querySelector('[aria-label="closeRoom"]')).toBeNull();
});

it.each(['leaveRoom', 'closeRoom'])('requires confirmation before sending %s', async type => {
    await render(); await click(type); await click('cancel'); expect(send).not.toHaveBeenCalled();
    await click(type); await click('confirm'); expect(send.mock.calls).toEqual([[{ type }]]);
});

it('gates join and create on connection, room code and remote layout', async () => {
    room = undefined; status = 'CLOSED'; await render();
    expect(button('createRoom').disabled).toBe(true); expect(button('joinRoom').disabled).toBe(true);
    status = 'OPEN'; act(() => useRoomSettingsStore.setState({ roomPassword: '  song  ' })); await render();
    expect(button('joinRoom').disabled).toBe(true); await click('createRoom');
    expect(send).toHaveBeenCalledWith({ type: 'createRoom', password: 'song', isTvClient: true });
    code = '1234'; await render(true); expect(document.querySelector('#create-room-password')).toBeNull();
    await click('joinRoom'); expect(join).toHaveBeenCalledOnce();
});

it.each(['promote', 'kick', 'demote'])('targets the selected participant when choosing %s', async action => {
    const guest = { deviceId: 'guest', displayName: 'Guest singer', role: action === 'demote' ? 'host' as const : 'member' as const, joinedAt: 2, lastSeen: 2, connectionIds: [], isTvConnection: false, isAgent: true };
    room = createTestRoom({ id: '1234', hostDeviceId: 'host', participants: {
        guest, host: { ...guest, deviceId: 'host', displayName: 'Main TV', role: 'host', joinedAt: 1, connectionIds: ['online'], isTvConnection: true, isAgent: false },
    } });
    await render();
    document.querySelector('summary')?.click();
    const rows = document.querySelectorAll('li');
    expect(rows[0]?.textContent).toContain('Main TV'); expect(rows[1]?.textContent).toContain('offline');
    await act(async () => { button('participantActionsFor').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    const item = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find(el => el.textContent === action);
    expect(item).toBeDefined(); await act(async () => item?.click());
    if (action !== 'demote') {
        expect(send).not.toHaveBeenCalled(); expect(document.querySelector('[role=dialog]')?.textContent).toContain(action === 'kick' ? 'confirmKickTitle' : 'confirmPromoteTitle');
        await click(action);
    }
    expect(send).toHaveBeenLastCalledWith({ type: `${action}Participant`, targetDeviceId: 'guest' });
});

it('limits moderation to hosts, allows only demotion of a TV, and discards cancelled actions', async () => {
    const member = { deviceId: 'host', displayName: 'Phone', role: 'member' as const, joinedAt: 2, lastSeen: 2, connectionIds: [], isTvConnection: false, isAgent: false };
    const tv = { ...member, deviceId: 'tv', displayName: 'Main TV', role: 'host' as const, isTvConnection: true };
    const guest = { ...member, deviceId: 'guest', displayName: 'Guest', joinedAt: 1 };
    const participants = { guest, host: member, tv };
    const renderParticipants = (hostDeviceId: string) =>
        act(() => root.render(h(ParticipantsPanel, { participants, hostDeviceId })));
    const press = (target: HTMLElement, key: string) => act(async () => {
        target.focus();
        target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
    const select = async (label: string) => {
        await press(button('participantActionsFor'), 'Enter');
        const item = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find(el => el.textContent === label);
        if (!item) throw new Error(`Missing menu item: ${label}`);
        await press(item, 'Enter');
    };

    renderParticipants('tv');
    expect(document.querySelectorAll('[aria-haspopup="menu"]')).toHaveLength(0);
    participantId = 'tv';
    renderParticipants('tv');
    expect(document.querySelectorAll('[aria-haspopup="menu"]')).toHaveLength(2);
    await select('kick');
    await click('cancel');
    expect(document.querySelector('[role=dialog]')).toBeNull();

    await select('promote');
    const dialog = document.querySelector<HTMLElement>('[role=dialog]');
    if (!dialog) throw new Error('Missing promotion dialog');
    await press(dialog, 'Escape');
    expect(document.querySelector('[role=dialog]')).toBeNull();
    expect(send).not.toHaveBeenCalled();

    participantId = 'host';
    renderParticipants('host');
    const trigger = [...document.querySelectorAll<HTMLButtonElement>('[aria-haspopup="menu"]')][0];
    if (!trigger) throw new Error('Missing TV moderation trigger');
    await press(trigger, 'Enter');
    expect([...document.querySelectorAll('[role=menuitem]')].map(item => item.textContent)).toEqual(['demote']);
});
