import { parseEnvFlagValue } from './base';

const DEFAULT_PREVIEW_API_HOST_TEMPLATE = 'pr-{pr}-vkara-api.giang.io.vn';

export type PreviewApiUrlOverrides = Partial<{
    NEXT_PUBLIC_API_URL: string;
    NEXT_PUBLIC_WS_URL: string;
    NEXT_PUBLIC_TIKTOK_API_URL: string;
}>;

/** Subset of `process.env` used by {@link resolvePreviewApiUrls}. */
export type ResolvePreviewApiUrlsEnv = {
    VERCEL_ENV?: string;
    VERCEL_GIT_PULL_REQUEST_ID?: string;
    VKARA_PREVIEW_API?: string;
    VKARA_PREVIEW_API_HOST_TEMPLATE?: string;
    NEXT_PUBLIC_API_URL?: string;
    NEXT_PUBLIC_TIKTOK_API_URL?: string;
};

function hostFromPublicEndpoint(url: string | undefined): string | null {
    const trimmed = url?.trim();
    if (!trimmed || trimmed.startsWith('/')) {
        return null;
    }
    try {
        return new URL(trimmed).host;
    } catch {
        return null;
    }
}

/** When unset, TikTok REST uses `NEXT_PUBLIC_API_URL` — mirror preview overrides in that case. */
function shouldOverrideTiktokApiUrl(
    apiUrl: string | undefined,
    tiktokUrl: string | undefined,
): boolean {
    const tiktok = tiktokUrl?.trim();
    if (!tiktok) {
        return true;
    }
    const apiHost = hostFromPublicEndpoint(apiUrl);
    const tiktokHost = hostFromPublicEndpoint(tiktok);
    if (!tiktokHost) {
        return false;
    }
    if (!apiHost) {
        return false;
    }
    return apiHost === tiktokHost;
}

/**
 * When building on Vercel for a pull-request preview, point public API/WS URLs
 * at the matching Coolify preview host. Returns overrides only in that case;
 * otherwise returns `undefined` so configured `NEXT_PUBLIC_*` values are kept.
 */
export function resolvePreviewApiUrls(
    env: ResolvePreviewApiUrlsEnv,
): PreviewApiUrlOverrides | undefined {
    if (env.VERCEL_ENV !== 'preview') {
        return undefined;
    }

    if (!parseEnvFlagValue(env.VKARA_PREVIEW_API, true)) {
        return undefined;
    }

    const prRaw = env.VERCEL_GIT_PULL_REQUEST_ID?.trim();
    if (!prRaw) {
        return undefined;
    }
    const pr = Number.parseInt(prRaw, 10);
    if (!Number.isFinite(pr) || pr <= 0) {
        return undefined;
    }

    const template =
        env.VKARA_PREVIEW_API_HOST_TEMPLATE?.trim() || DEFAULT_PREVIEW_API_HOST_TEMPLATE;
    const host = template.replaceAll('{pr}', String(pr));
    const apiUrl = `https://${host}`;
    const wsUrl = `wss://${host}/ws`;

    const overrides: PreviewApiUrlOverrides = {
        NEXT_PUBLIC_API_URL: apiUrl,
        NEXT_PUBLIC_WS_URL: wsUrl,
    };

    if (shouldOverrideTiktokApiUrl(env.NEXT_PUBLIC_API_URL, env.NEXT_PUBLIC_TIKTOK_API_URL)) {
        overrides.NEXT_PUBLIC_TIKTOK_API_URL = apiUrl;
    }

    return overrides;
}

/** Apply {@link resolvePreviewApiUrls} to `target` (defaults to `process.env`). */
export function applyPreviewApiUrlEnvOverrides(
    target: Record<string, string | undefined> = process.env,
): PreviewApiUrlOverrides | undefined {
    const overrides = resolvePreviewApiUrls({
        VERCEL_ENV: target.VERCEL_ENV,
        VERCEL_GIT_PULL_REQUEST_ID: target.VERCEL_GIT_PULL_REQUEST_ID,
        VKARA_PREVIEW_API: target.VKARA_PREVIEW_API,
        VKARA_PREVIEW_API_HOST_TEMPLATE: target.VKARA_PREVIEW_API_HOST_TEMPLATE,
        NEXT_PUBLIC_API_URL: target.NEXT_PUBLIC_API_URL,
        NEXT_PUBLIC_TIKTOK_API_URL: target.NEXT_PUBLIC_TIKTOK_API_URL,
    });
    if (!overrides) {
        return undefined;
    }
    for (const [key, value] of Object.entries(overrides)) {
        if (value !== undefined) {
            target[key] = value;
        }
    }
    return overrides;
}