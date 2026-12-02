import { Component, type ReactNode } from 'react';

export type ErrorEvent = {
    event_id?: string;
    request?: {
        headers?: Record<string, string>;
        cookies?: Record<string, string>;
        data?: unknown;
    };
    extra?: Record<string, unknown>;
    contexts?: Record<string, Record<string, unknown> | undefined>;
    user?: Record<string, unknown>;
};

export function captureException(_error: unknown, _hint?: unknown) {}

export function setUser(_user: unknown) {}

export function setTag(_key: string, _value: string) {}

export function setContext(_key: string, _value: unknown) {}

export function getCurrentScope() {
    return { setTag(_key: string, _value: string) {} };
}

export function getGlobalScope() {
    return { setAttributes(_values: Record<string, unknown>) {} };
}

type BoundaryProps = {
    children?: ReactNode;
    fallback?: (props: { error: Error; resetError: () => void }) => ReactNode;
    showDialog?: boolean;
};

export class ErrorBoundary extends Component<BoundaryProps, { error: Error | null }> {
    state = { error: null as Error | null };

    static getDerivedStateFromError(error: Error) {
        return { error };
    }

    render() {
        if (this.state.error && this.props.fallback) {
            return this.props.fallback({
                error: this.state.error,
                resetError: () => this.setState({ error: null }),
            });
        }
        return this.props.children;
    }
}
