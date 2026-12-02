/** v1 has no speech service. Voice search stays on the browser engine. */
export function useWhisperAvailable() {
    return { whisperAvailable: false, checked: true };
}
