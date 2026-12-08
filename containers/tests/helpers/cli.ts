import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';

export async function runCli(entry: URL, fixtureEntry: string, load: () => Promise<unknown>) {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((line) => {
        stdout.push(String(line));
    });
    const error = vi.spyOn(console, 'error').mockImplementation((line) => {
        stderr.push(String(line));
    });
    const exited = Symbol('CLI exited');
    let status = 0;
    const exit = vi.spyOn(process, 'exit').mockImplementation((code) => {
        status = Number(code ?? 0);
        throw exited;
    });

    // Redirect only this entry's root; dependencies still resolve at their real locations.
    vi.doMock('node:url', async (importOriginal) => {
        const actual = await importOriginal<typeof import('node:url')>();
        return {
            ...actual,
            fileURLToPath(input: string | URL) {
                const file = fileURLToPath(input);
                return file === fileURLToPath(entry) ? resolve(fixtureEntry) : file;
            },
        };
    });
    vi.resetModules();
    try {
        await load();
    } catch (err) {
        if (err !== exited) throw err;
    } finally {
        vi.doUnmock('node:url');
        exit.mockRestore();
        error.mockRestore();
        log.mockRestore();
    }
    return { status, stdout: stdout.join('\n'), stderr: stderr.join('\n') };
}
