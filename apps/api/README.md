# vkara API

Bun + Elysia backend: REST, WebSocket rooms, Redis, BullMQ.

Setup and env vars: [repository README](../../README.md#quick-start) and [Docker deployment](../../containers/README.md).

```bash
bun run dev:api   # from repo root
```

Default port: **8000**.

### Embed playability (optional)

All flags use the same format: `true` | `false` | `1` | `0` | `yes` | `no` | `on` | `off` (case-insensitive). Unset boolean flags default to **off**.

| Variable                        | Default         | Description                                                             |
| ------------------------------- | --------------- | ----------------------------------------------------------------------- |
| `VKARA_EMBED_CACHE_TTL_SECONDS` | `2592000` (30d) | Redis TTL for `youtube-embed:{videoId}` (`0` / `1`)                     |
| `VKARA_EMBED_PREFILTER_AT_LIST` | off             | Filter non-embeddable videos from search, related, and playlist preview |

WebSocket add/play always checks embeddability (Redis-backed). With prefilter off, search/related behave as before.

### Playback protocol rollout

Deploy clients that send playback tags before switching the API. `pause`, `syncPlaybackPosition` and `syncTikTokPhotoIndex` must send the current `observation` (`playbackEpoch` and `revision`). `seek` and `replay` must send the current `playbackEpoch` and a `commandId` of the form `uuid-v4:positive-sequence`. The same-track Play Now controller may omit `commandId` on a tagged `replay`; it must keep the envelope `id` unchanged if the frame is duplicated. Old clients need a reload or update. Do not automatically retry seek/replay across reconnects: an unseen older command can still overwrite a newer action from another device.

A stale tagged `pause` returns `INVALID_MESSAGE` with the original `requestId`. Use the authoritative room state to reconcile the local player; do not resend the stale pause. Stale position reports are silently discarded.

Use a coordinated API cutover, not a rolling update against the same Redis room keys. Drain old WebSockets and stop all old API writers (including HTTP room control and workers) before letting the new API accept traffic. Old APIs can change tracks without clearing newer metadata; Redis cannot tell that the same video ID now refers to a different occurrence. On first access, the new API invalidates any saved command predating the dedup ledger, preserving the room position. If rolling back to an older API that can write the same room keys, do not reuse the affected live playback state on a later upgrade: recreate affected rooms or reset their playback epochs, latest commands and dedup ledgers while all writers are stopped.
