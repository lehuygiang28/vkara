export function createResultCache<T>(cap: number) {
    const values = new Map<string, T>();

    return {
        async get(key: string, load: () => Promise<T>): Promise<T> {
            if (values.has(key)) {
                const cached = values.get(key) as T;
                values.delete(key);
                values.set(key, cached);
                return cached;
            }

            const value = await load();
            values.set(key, value);
            while (values.size > cap) {
                const oldest = values.keys().next().value;
                if (oldest === undefined) break;
                values.delete(oldest);
            }
            return value;
        },
        size(): number {
            return values.size;
        },
    };
}
