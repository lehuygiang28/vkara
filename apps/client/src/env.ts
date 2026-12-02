function origin(): string {
    if (typeof window === 'undefined') return 'http://localhost:3000';
    return window.location.origin;
}

const appOrigin = origin();

export const env = {
    NEXT_PUBLIC_API_URL: appOrigin,
    NEXT_PUBLIC_TIKTOK_API_URL: appOrigin,
    NEXT_PUBLIC_WS_URL: appOrigin,
    NEXT_PUBLIC_APP_URL: appOrigin,
    NEXT_PUBLIC_GOOGLE_ANALYTICS_ID: undefined as string | undefined,
    NEXT_PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN: undefined as string | undefined,
    NEXT_PUBLIC_VKARA_EXPERIMENTS: undefined as string | undefined,
    NEXT_PUBLIC_SENTRY_DSN: undefined as string | undefined,
    NEXT_PUBLIC_SENTRY_ENVIRONMENT: undefined as string | undefined,
    NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE: undefined as string | undefined,
    NEXT_PUBLIC_SENTRY_REPLAYS_SESSION_SAMPLE_RATE: undefined as string | undefined,
    NEXT_PUBLIC_SENTRY_REPLAYS_ON_ERROR_SAMPLE_RATE: undefined as string | undefined,
    NEXT_PUBLIC_SENTRY_ENABLED: undefined as string | undefined,
    WHISPER_URL: undefined as string | undefined,
    HF_TOKEN: undefined as string | undefined,
    VKARA_AIO: undefined as string | undefined,
    NODE_ENV: 'production',
};
