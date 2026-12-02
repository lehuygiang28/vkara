import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';

type Loaded<P> = ComponentType<P> | { default: ComponentType<P> };

/** Load a route or panel on first render. Vite has no server render, so there is no `ssr` switch. */
export function load<P extends object>(
    loader: () => Promise<Loaded<P>>,
    fallback: ReactNode = null,
) {
    const Lazy = lazy(() =>
        loader().then((loaded) => {
            if (typeof loaded === 'function') return { default: loaded as ComponentType<P> };
            return loaded;
        }),
    );
    return function LoadedView(props: P) {
        return (
            <Suspense fallback={fallback}>
                <Lazy {...props} />
            </Suspense>
        );
    };
}
