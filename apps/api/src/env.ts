import { createEnv } from '@t3-oss/env-core';
import {
    embedEnv,
    envSkipValidation,
    experimentsEnv,
    loggerEnv,
    playwrightProxyEnv,
    redisEnv,
    sentryServerEnv,
    serverEnv,
    tlsEnv,
} from '@vkara/env';

export const env = createEnv({
    extends: [
        embedEnv(),
        experimentsEnv(),
        playwrightProxyEnv(),
        redisEnv(),
        sentryServerEnv(),
        serverEnv(),
        tlsEnv(),
        loggerEnv(),
    ],
    server: {},
    // Copy: with emptyStringAsUndefined, t3-env deletes empty keys from the object it is given.
    // Passing process.env itself erased an explicit empty VKARA_IDLE_PLAYLIST_URL (feature off).
    runtimeEnv: { ...process.env },
    emptyStringAsUndefined: true,
    skipValidation: envSkipValidation(),
});
