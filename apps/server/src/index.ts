import { createRedisOptions } from '@vkara/redis';
import Redis from 'ioredis';

import { createRoomActor } from './actor.ts';
import { videoIsEmbeddable } from './embed.ts';
import { redisJsonCache } from './json-cache.ts';
import { startServer } from './app.ts';
import { playlistVideos } from './youtube.ts';
import { redisRoomStore } from './store.ts';

const port = Number(process.env.PORT ?? 3000);
const origin = process.env.PUBLIC_ORIGIN ?? `http://localhost:${port}`;
const redis = new Redis(createRedisOptions(process.env));
const actor = createRoomActor({
    store: redisRoomStore(redis),
    embeddable: (videoId) => videoIsEmbeddable(videoId, origin),
    loadPlaylist: (playlistUrlOrId) =>
        playlistVideos(playlistUrlOrId, { fetchAll: true, videoLimit: 200 }),
});

startServer(actor, port, { cache: redisJsonCache(redis) });
setInterval(() => {
    void actor.sweep();
}, 60_000);
