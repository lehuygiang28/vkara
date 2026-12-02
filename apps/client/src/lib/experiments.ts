import { useExperimentsConfigStore } from '@/store/experimentsConfigStore';

/** Experiments turn on only after the room config says they are on. */
export function isExperimentsEnabled(): boolean {
    const { status, experimentsEnabled } = useExperimentsConfigStore.getState();
    if (status !== 'ready') {
        return false;
    }
    return experimentsEnabled;
}

export function useExperimentsEnabled(): boolean {
    return useExperimentsConfigStore((state) =>
        state.status === 'ready' ? state.experimentsEnabled : false,
    );
}
