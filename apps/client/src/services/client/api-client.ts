import { resolveUrl } from '@vkara/room';

/** Same origin as the page. Vite proxies these paths to the Node server in dev. */
export function resolveApiBaseUrl(override?: string | null): string {
    const base = override?.trim();
    if (base) return resolveUrl(base);
    if (typeof window !== 'undefined') return window.location.origin;
    return 'http://localhost:3000';
}

const API_URL = resolveApiBaseUrl();

function buildApiUrl(path: string, baseUrl?: string | null): string {
    const apiUrl = baseUrl !== undefined ? resolveApiBaseUrl(baseUrl) : API_URL;
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    if (apiUrl.startsWith('/')) {
        return `${apiUrl}${normalizedPath}`;
    }
    return new URL(path, apiUrl).toString();
}

type JsonRecord = Record<string, unknown>;

export type ApiPostOptions = {
    /** When set, use this origin instead of the page origin. */
    baseUrl?: string | null;
};

export async function apiGet<TResponse>(
    path: string,
    signal?: AbortSignal,
    options?: ApiPostOptions,
): Promise<TResponse> {
    const url = buildApiUrl(path, options?.baseUrl);
    const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal,
    });

    if (!response.ok) {
        throw new Error(`API request failed (${response.status}) for ${path}`);
    }

    return (await response.json()) as TResponse;
}

export async function apiPost<TResponse, TBody extends JsonRecord = JsonRecord>(
    path: string,
    body: TBody,
    signal?: AbortSignal,
    options?: ApiPostOptions,
): Promise<TResponse> {
    const url = buildApiUrl(path, options?.baseUrl);
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
    });

    if (!response.ok) {
        throw new Error(`API request failed (${response.status}) for ${path}`);
    }

    return (await response.json()) as TResponse;
}
