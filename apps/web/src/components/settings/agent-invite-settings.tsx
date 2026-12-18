'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Bot } from 'lucide-react';

import { SettingsBlock } from '@/components/settings/settings-section';
import { useRoomShare } from '@/components/settings/use-room-share';
import { Button } from '@/components/ui/button';
import { toast } from '@/hooks/use-toast';
import { buildAgentInviteInstructions } from '@/lib/agent-invite-instructions';
import { copyTextToClipboard } from '@/lib/copy-text-to-clipboard';
import { mintJoinTokenFromWs } from '@/lib/mint-join-token-from-ws';
import { useCurrentLocale, useScopedI18n } from '@/locales/client';
import { useWebSocket } from '@/providers/websocket-provider';

/** Copies join instructions for an AI agent; moved unchanged out of the room section. */
export function AgentInviteSettings() {
    const { room, isHost, sharePassword } = useRoomShare();
    const { ensureConnectedAndSend, connectionStatus } = useWebSocket();
    const tRoom = useScopedI18n('roomSettings');
    const locale = useCurrentLocale();
    const isConnected = connectionStatus === 'OPEN';
    const [agentJoinToken, setAgentJoinToken] = useState<string>();
    const [agentJoinTokenPending, setAgentJoinTokenPending] = useState(false);
    const agentJoinTokenRoomRef = useRef<string | undefined>(undefined);

    useEffect(() => {
        if (!room?.id || sharePassword || !isHost || !isConnected) {
            setAgentJoinToken(undefined);
            setAgentJoinTokenPending(false);
            agentJoinTokenRoomRef.current = undefined;
            return;
        }

        if (agentJoinTokenRoomRef.current === room.id) {
            return;
        }

        let cancelled = false;
        setAgentJoinTokenPending(true);
        void mintJoinTokenFromWs(ensureConnectedAndSend).then((token) => {
            if (cancelled) {
                return;
            }
            if (token) {
                agentJoinTokenRoomRef.current = room.id;
                setAgentJoinToken(token);
            } else {
                setAgentJoinToken(undefined);
            }
            setAgentJoinTokenPending(false);
        });

        return () => {
            cancelled = true;
        };
    }, [ensureConnectedAndSend, isConnected, isHost, room?.id, sharePassword]);

    const copyAgentInstructions = useCallback(() => {
        if (!room?.id || typeof window === 'undefined') {
            return;
        }

        if (!sharePassword && !isHost) {
            toast({
                title: tRoom('copyAgentInstructionsHostOnly'),
                variant: 'destructive',
                duration: 2800,
            });
            return;
        }

        if (!sharePassword && agentJoinTokenPending) {
            toast({
                title: tRoom('copyAgentInstructionsPreparing'),
                duration: 1800,
            });
            return;
        }

        if (!sharePassword && !agentJoinToken) {
            toast({
                title: tRoom('copyAgentInstructionsFailed'),
                variant: 'destructive',
                duration: 2800,
            });
            return;
        }

        const text = buildAgentInviteInstructions({
            llmsTxtUrl: `${window.location.origin}/llms.txt`,
            roomId: room.id,
            locale,
            password: sharePassword || undefined,
            joinToken: agentJoinToken,
        });

        void copyTextToClipboard(text).then((copied) => {
            if (!copied) {
                toast({
                    title: tRoom('copyAgentInstructionsFailed'),
                    variant: 'destructive',
                    duration: 2800,
                });
                return;
            }

            toast({
                title: tRoom('copyAgentInstructionsSuccess'),
                variant: 'success',
                duration: 1800,
            });
        });
    }, [
        agentJoinToken,
        agentJoinTokenPending,
        isHost,
        locale,
        room?.id,
        sharePassword,
        tRoom,
    ]);

    if (!room) return null;

    return (
        <SettingsBlock>
            <div className="space-y-2">
                <Button
                    type="button"
                    variant="secondary"
                    className="w-full gap-2"
                    onClick={copyAgentInstructions}
                    disabled={!sharePassword && isHost && agentJoinTokenPending}
                >
                    <Bot className="h-4 w-4 shrink-0" aria-hidden />
                    {tRoom('copyAgentInstructions')}
                </Button>
                <p className="text-xs text-muted-foreground">
                    {tRoom('copyAgentInstructionsHint')}
                </p>
            </div>
        </SettingsBlock>
    );
}
