import { Component, type ReactNode, useCallback, useMemo } from 'react';

import { RecoveryShell } from '@/components/sentry/recovery-shell';
import { useErrorBoundaryRecovery } from '@/hooks/use-error-boundary-recovery';
import { documentRecoveryPhaseLabel } from '@/lib/recovery-phase-label';

type FallbackProps = {
    error: Error;
    resetError: () => void;
};

type BoundaryProps = {
    children?: ReactNode;
    fallback: (props: FallbackProps) => ReactNode;
};

type BoundaryState = { error: Error | null };

class RenderBoundary extends Component<BoundaryProps, BoundaryState> {
    state: BoundaryState = { error: null };

    static getDerivedStateFromError(error: Error): BoundaryState {
        return { error };
    }

    render() {
        if (this.state.error) {
            return this.props.fallback({
                error: this.state.error,
                resetError: () => this.setState({ error: null }),
            });
        }
        return this.props.children;
    }
}

function toRecoverableError(error: unknown): Error & { digest?: string } {
    if (error instanceof Error) {
        return error;
    }
    return new Error(typeof error === 'string' ? error : 'Unknown render error');
}

function AutoRecoverFallback({ error, resetError }: FallbackProps) {
    const recoverable = useMemo(() => toRecoverableError(error), [error]);
    const phase = useErrorBoundaryRecovery(recoverable, resetError);
    const shellPhase = phase === 'reporting' ? 'retrying' : phase;

    return (
        <RecoveryShell
            phase={shellPhase}
            label={documentRecoveryPhaseLabel(shellPhase)}
            className="flex min-h-[30vh] items-center justify-center px-6 py-10"
        />
    );
}

export function AppErrorBoundary({ children }: { children: ReactNode }) {
    const renderFallback = useCallback(
        (props: FallbackProps) => <AutoRecoverFallback {...props} />,
        [],
    );

    return <RenderBoundary fallback={renderFallback}>{children}</RenderBoundary>;
}
