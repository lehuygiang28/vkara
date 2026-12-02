export async function readJsonBody(
    read: () => Promise<unknown>,
): Promise<{ ok: true; value: unknown } | { ok: false }> {
    try {
        return { ok: true, value: await read() };
    } catch {
        return { ok: false };
    }
}
