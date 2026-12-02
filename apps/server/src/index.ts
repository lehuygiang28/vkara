import { createRedisOptions } from '@vkara/redis';
import Redis from 'ioredis';

import { createRoomActor } from './actor';
import { videoIsEmbeddable } from './embed';
import { startServer } from './app';
import { playlistVideos } from './youtube';
import { redisRoomStore } from './store';

const port = Number(process.env.PORT ?? 3000);
const origin = process.env.PUBLIC_ORIGIN ?? `http://localhost:${port}`;
const redis = new Redis(createRedisOptions(process.env));
const actor = createRoomActor({
    store: redisRoomStore(redis),
    embeddable: (videoId) => videoIsEmbeddable(videoId, origin),
    loadPlaylist: playlistVideos,
});

startServer(actor, port);
setInterval(() => {
    void actor.sweep();
}, 60_000);
