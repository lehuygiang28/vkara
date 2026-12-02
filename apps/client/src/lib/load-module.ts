/** Turn a dynamic import result into the module shape React.lazy expects. */
export function lazyModule<T>(loaded: T | { default: T }): { default: T } {
    if (loaded !== null && typeof loaded === 'object' && 'default' in loaded) {
        return { default: loaded.default };
    }
    return { default: loaded as T };
}
