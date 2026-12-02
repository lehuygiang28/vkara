import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';

type Loaded<P> = ComponentType<P> | { default: ComponentType<P> };

export default function dynamic<P extends object>(
    loader: () => Promise<Loaded<P>>,
    options?: { loading?: () => ReactNode; ssr?: boolean },
) {
    const Lazy = lazy(() =>
        loader().then((loaded) => {
            if (typeof loaded === 'function') return { default: loaded as ComponentType<P> };
            return loaded;
        }),
    );
    return function Dynamic(props: P) {
        const pending = options?.loading ? options.loading() : null;
        return (
            <Suspense fallback={pending}>
                <Lazy {...props} />
            </Suspense>
        );
    };
}
