# API test audit

Paths are relative to `apps/api/tests`. Each numbered item names a regression caught by the corresponding test in source order. These are possible failures, not claims about past incidents.

## `integration/guest-room-reconnect.bun.ts`

1. A disconnect loses the remote's host seat, or leaving preserves its authority. This exercises real sockets, including denial of expired credentials and host handoff. Run separately with `bun run test:guest-room-reconnect:integration` from `apps/api`.

## `modules/public-config.test.ts`

1. The API advertises experiments by default or ignores an explicit opt-in.

## `modules/room/advance-queue.test.ts`

1. Advancing drops the unchanged tail.
2. Concurrent additions jump ahead of retained songs or arrive out of order.
3. An addition to an initially empty queue disappears.
4. A consumed snapshot ID reappears alongside a new addition.

## `modules/room/apply-tv-restore.test.ts`

1. Restore accepts more than 200 songs or volume above 100.
2. Restoring playback without history loses the current song or its settings.
3. An older snapshot inherits autoplay or a stale candidate.
4. More than 64 caption tracks survive restore.
5. Malformed numeric inputs throw or leave photo indices or volume outside their limits. This does not assert a finite current time.

## `modules/room/assign-host.test.ts`

1. An agent takes a vacant primary host slot.
2. An agent becomes the TV's remote co-host.
3. The first human remote fails to become the TV's co-host.

## `modules/room/claim-host.test.ts`

1. An ordinary member can claim host authority.
2. A device outside the room can claim the host slot.
3. A TV already holding host authority cannot reclaim the primary slot.

## `modules/room/guest-resume.test.ts`

1. A stored credential exposes the original token or validates a different token.
2. Malformed resume proof throws or passes verification.
3. Ordinary join or public room state exposes resume proof.
4. Handoff promotes the wrong human when eligible remotes tie.
5. A non-host departure or a remaining remote host triggers unnecessary promotion.

## `modules/room/lock-participants.test.ts`

1. An unlocked room refuses a new device.
2. A locked room admits a stranger.
3. A locked room refuses a known participant.
4. Unlocked seats use the longer locked expiry.
5. Locked seats use the shorter unlocked expiry.
6. Restart grants a fresh lease to an expired guest seat.
7. An offline unlocked participant remains after the grace period.
8. Locking fails to preserve the offline allowlist through the longer grace period.
9. Pruning the primary host leaves its live successor without authority.
10. Pruning the host promotes an agent.
11. A member passes the host-role check or a host fails it.
12. An outsider may unlock the room or an in-room member cannot.

## `modules/room/room-commands.test.ts`

1. Adding the first song leaves playback idle or clients uninformed.
2. Adding another song loses it instead of queueing it.
3. Immediate play fails to switch the current video or notify listeners.
4. Empty-queue advance loses the candidate or retains it for a second play.
5. A blocked candidate becomes the current video.
6. A stale advance overwrites a newer immediate-play selection.
7. A failed embed lookup leaves a finished song marked as playing.
8. An in-flight autoplay lookup supersedes a newly queued song.
9. A concurrent addition jumps ahead of a retained song beyond the skip limit.
10. An eligible related song never becomes a candidate or is not published.
11. A blocked related song is stored or announced.
12. Batch add to an empty room fails to start the head and retain the tail.
13. Batch add queues the currently playing song again.
14. An entirely blocked batch reports success.
15. A batch consisting only of duplicates reports success.

## `modules/room/upsert-participant.test.ts`

1. A newly identified agent is stored as human.
2. A new human is marked as an agent.
3. Rejoining clears a known agent flag.
4. An existing seat ignores a later agent designation.

## `modules/url-commands/http-room-control.test.ts`

1. Session creation leaks a password, session token or private device identifier in public state or logs.
2. A room ID alone grants a passwordless session.
3. Replaying a consumed join token grants another session.
4. Different credential errors reveal whether a room exists.
5. Wrong-room queue requests mutate playback, or an authorized request never queues its resolved video.
6. Replaying a once-only command repeats search or queue insertion.
7. Leaving fails to revoke the agent's session or remove its seat.
8. Passwordless rooms admit ID-only requests across the tested room range.
9. An eleventh mutation within the rate window reaches playback.
10. An unresolved video mutates the queue.
11. Missing or expired once-only authorization starts hydration or queue insertion.
12. HTTP session creation grants an agent the vacant host slot.
13. Removing an agent also removes the TV.

## `modules/url-commands/join-token.test.ts`

1. A token cannot be redeemed for its room, has the wrong expiry, or works twice.
2. An attempt against another room burns the legitimate token.
3. Simultaneous redemptions both succeed.
4. Redemption succeeds after eviction.
5. Invalid token or room syntax is accepted.
6. A corrupt token record remains redeemable or is restored.
7. The mint response includes secrets beyond the requested binding.

## `modules/url-commands/mcp-tools.test.ts`

1. Building then parsing a URL loses its room, name, search query or karaoke option.
2. A mutation URL targets a different room from its binding.
3. The builder accepts a room password.
4. A token-based join link omits the token or embeds a password.
5. A minted once-only value cannot be used in a queue URL.
6. A bound mutation URL loses the participant name or once-only authorization.
7. MCP builds a destructive command URL.

## `modules/url-commands/mint-bound.test.ts`

1. A missing room yields a token or the wrong error class.
2. Minting succeeds without the required room password.
3. Matching credentials fail to yield a token for the requested binding.
4. A public passwordless room issues a bound token.
5. A password for one room authorizes another.

## `modules/youtube/channel-cache.test.ts`

1. Valid channel JSON cannot be recovered from Redis.
2. Non-string channel identity fields reach callers as valid cache hits.

## `modules/youtube/embed-playability-cache.test.ts`

1. Batch reads confuse a negative hit with a miss or associate results with the wrong ID.
2. Redis writes lose the configured expiry or encode a blocked result as playable.

## `modules/youtube/embeddable.test.ts`

1. Escaped preview JSON hides a valid OK status.
2. Parsing discards the upstream error reason.
3. An ordinary OK preview is blocked.
4. An owner-disabled video is offered for embedding.
5. An ERROR preview is treated as playable.
6. A live stream is rejected solely for its status.
7. Missing preview data is treated as playable.
8. UNPLAYABLE status passes the embed filter.
9. The parser fabricates a preview when the marker is absent.

## `modules/youtube/fetch-playlist-details-cached.test.ts`

1. A metadata-only cache hit prevents recovery of missing songs.
2. A partial upstream response poisons Redis.
3. A complete cache hit unnecessarily refetches the playlist.
4. Refresh uses stale data or stores fresh data under a partial scope.

## `modules/youtube/fetch-playlist-videos.test.ts`

1. Metadata-only youtubei responses yield an empty playlist despite available lockup rows.
2. Redis-backed preparation loses the Vietnamese lockup view count.
3. The Redis-backed video path skips browse metadata or preparation when youtubei already has videos.
4. Standard playlist rows are discarded or require an unnecessary browse request.

## `modules/youtube/in-flight-dedup.test.ts`

1. Concurrent calls for one key execute the factory twice.
2. Different keys receive each other's result.
3. A settled value prevents a fresh run.
4. A rejected request prevents retry.

## `modules/youtube/load-video-from-next.test.ts`

1. A video parser exception loses the raw next response or goes unreported.
2. Missing contents trigger an unnecessary load or error report.

## `modules/youtube/map-with-concurrency.test.ts`

1. Empty input returns phantom results.
2. Mapped results do not correspond to input positions.
3. A zero worker limit silently drops input items.

## `modules/youtube/parse-playlist-browse.test.ts`

1. Lockup rows lose video identity, duration or channel.
2. Empty or non-video lockups produce bogus videos.
3. Pagination stops when the continuation is in a sibling section.
4. Pagination stops on an appended continuation action.

## `modules/youtube/playlist-details-cache.test.ts`

1. A valid stored playlist cannot be read back.
2. A malformed playlist object or ID passes as valid.
3. An invalid video entry survives cache validation.
4. A limited preview returns the entire cached playlist.
5. A full playlist write uses a noncanonical key or writes extra entries.

## `modules/youtube/renderer-metadata.test.ts`

1. Vietnamese view counts or adjacent upload dates produce the wrong number.
2. A collaboration suffix corrupts the primary channel label.
3. Mix panel rows lose their view counts.
4. Later metadata loses verification or fails to update the count.

## `modules/youtube/resolve-compact-channels.test.ts`

1. Compact results missing channel data never recover full-video channels.
2. An available lockup label still triggers a network lookup.

## `modules/youtube/resolve-embed-playability.test.ts`

1. Cached positive or negative verdicts are lost.
2. Cache misses fail to return or persist the fetched verdict.

## `modules/youtube/resolve-embeddable-queue.test.ts`

1. An empty queue initiates an embed lookup or returns a video.
2. TikTok playback is gated by a YouTube lookup.
3. A blocked queue causes unbounded Redis lookups in one advance.

## `modules/youtube/resolve-watch-videos-url.test.ts`

1. A watch_videos redirect fails to resolve to its list URL.
2. A redirect without a list ID is accepted.
3. A non-YouTube redirect destination receives a request.
4. An unresolved YouTube redirect chain exceeds four hops.
5. A stalled redirect never aborts.
6. A normal playlist URL is altered or fetched during normalization.

## `modules/youtube/safe-parse-related.test.ts`

1. Successful related parsing loses the returned items.
2. An upstream related parser exception escapes or goes unreported.
3. Successful continuation parsing loses the next-page token.
4. Malformed continuation data throws rather than returning no token and reporting the failure.
5. An already loaded related shelf is replaced by raw parser results.
6. Video-load failure discards a valid raw continuation.

## `modules/youtube/sing-king-embed-prefilter.test.ts`

1. A fully blocked search page still offers unplayable songs.
2. Filtering a mixed page drops the sole playable result or retains blocked rows.
3. Disabling the search prefilter still removes results.
4. A fully blocked 20-song queue produces a playable item or leaves blocked songs pending.
5. Skipping three blocked songs loses the playable head or reorders its tail.

## `modules/youtube/video-mapper.test.ts`

1. Sparse thumbnail metadata leaves the smallest or largest canonical size missing.
2. No upstream thumbnails leaves the video without fallback sizes.

## `modules/youtube/video-validation.test.ts`

1. A valid search result is rejected.
2. Search accepts an invalid ID or empty, whitespace-only or null title.
3. A valid mapped video fails playback validation.
4. Playback accepts a short ID or empty title.

## `modules/youtube/youtube-outbound-fetch.test.ts`

1. Bun TLS failures are not recognized as network failures.
2. A stale socket without an errno is not recognized.
3. Application errors are misclassified as transient network failures.
4. The explicit insecure-TLS option is ignored.
5. Retry reuses keepalive after a transient failure or never returns the successful response.

## `modules/youtube/youtubei-native-fetch.test.ts`

1. Joining the youtubei base and endpoint creates a double slash or drops query parameters.

## `plugins/url-commands-http-routes.test.ts`

1. A required session or playback route disappears or a destructive host route appears.

## `schemas/client-message.test.ts`

1. Valid control frames such as ping and nextVideo fail validation.
2. Missing or mistyped base fields pass validation.
3. Unknown or empty message types pass validation.
4. Joining without a string room ID passes validation.
5. A malformed video can enter through addVideo.
6. Mistyped playback fields reach the handler.
7. A caption sync without a tracks array reaches the handler.
8. Valid TikTok photo navigation is refused.
9. Autoplay toggles accept a nonboolean or refuse a boolean.
10. Candidate validation loses the association between the candidate and the current video.
11. A well-formed single-video add is rejected.
12. A valid batch add is rejected or an empty batch passes.
13. Room protection and identity validation reject legitimate frames or accept incomplete participant commands.

## `sentry-capture.test.ts`

1. Reporting an unexpected exception throws when Sentry has not been initialized.

## `utils/common.test.ts`

1. Generated room numbers fall outside the configured digit range at the sampled random values.
2. The default generator no longer yields six digits at the lower bound.
3. Shuffling empty, singleton or null input corrupts it.
4. A deterministic two-item shuffle does not swap the pair.
5. Valid falsy values are mistaken for missing data.
6. Legacy video payloads retain an obsolete channel shape or lack thumbnails.
7. TikTok thumbnails are replaced with YouTube images.
8. Serialized rooms expose clients or send legacy channels in playback and queue data.
9. Client room state leaks the password or conceals that protection is enabled.
10. A passwordless room is advertised as protected.

## `utils/room-store.test.ts`

1. Duplicate detection overlooks either playback or the queue.
2. A song absent from the room is flagged as a duplicate.

## `youtube/fetch-playlist-details.test.ts`

1. A standard playlist response loses metadata or video rows.
2. A metadata failure prevents returning fallback details with the requested ID.
3. A mix issues a standard metadata lookup or loses the seed title or video count.
