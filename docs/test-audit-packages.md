# Package test audit

Each heading is a file under `packages/`. Each bullet identifies one surviving test, in source order, by the regression its assertions catch. A parameterized test occupies one bullet for its input table. These are failure scenarios, not claims of past incidents.

## cache-redis/tests/bool-cache.test.ts

- An empty lookup invents cache entries.
- MGET loses the distinction between cached false, true, and absent.
- A failed MGET propagates instead of yielding a miss.
- Bulk writes omit a key, encode false as true, or fail to send its expiry to Redis.
- A failed bulk write rejects the caller's operation.

## cache-redis/tests/json-cache.test.ts

- A missing key produces a value instead of a miss.
- A valid cached object is lost or returned as raw text.
- Valid JSON with the wrong fields reaches a caller as a cache hit.
- Malformed JSON crashes the read instead of missing.
- Writes store the wrong JSON or omit the 120-second expiry.

## curated-playlists/tests/catalog.test.ts

- An invalid playlist URL gets into a loaded catalog.
- English users see Vietnamese-only or empty rows, or the first Vietnamese playlist moves.
- Duplicate karaoke rows lose playlists or put the other locale's list first.
- The shipped file produces multiple karaoke rows, loses a playlist, or starts English users on the wrong list.

## env/tests/base.test.ts

- An unset flag ignores its caller's true or false default.
- Recognized flag strings resolve to the opposite boolean.
- An unknown flag enables a feature whose default is false.
- Zero, missing, or nonnumeric input replaces a valid positive default.
- A configured positive integer is ignored in favor of the default.

## env/tests/embed.test.ts

- An unconfigured installation starts prefiltering embeds.
- The embed flag ignores `true` or treats `0` as enabled.
- A configured 3,600-second TTL is ignored.

## env/tests/experiments.test.ts

- The server ignores its experiment flag or enables experiments by default.
- A web build with no flags enables experiments.
- A server-only opt-in leaks into the browser.
- The browser ignores the public flag or treats public `0` as enabled.

## env/tests/resolve-preview-api-urls.test.ts

- A Vercel PR preview points HTTP or WebSocket traffic at the wrong backend.
- A custom preview host template is ignored.
- Preview setup overwrites an independently hosted TikTok API.
- An unset TikTok endpoint fails to follow the preview API.
- Production receives preview overrides.
- A preview without a PR number gets a fabricated endpoint.
- Explicit opt-out still rewrites endpoints.
- Computed preview endpoints never reach the target environment record.

## env/tests/sentry.test.ts

- Explicit environment aliases send events to the wrong environment.
- Production Vercel hosts are tagged development.
- Local or preview errors are reported as production.
- Host detection overrides an explicit environment.
- Default tracing samples production at the development rate.
- Valid trace rates, including zero, are overridden.
- Out-of-range or nonnumeric rates replace environment defaults.
- Production session replays sample at the development rate or error replays are undersampled.
- Sentry enables without a DSN.
- Configured opt-out is ignored despite a DSN.
- Production admits info logs by default.
- An explicit log list loses allowed levels or includes unrecognized ones.
- Unconfigured cron monitoring includes jobs beyond room cleanup.
- Wildcard, none, or explicit job lists monitor the wrong jobs.

## env/tests/server.test.ts

- Missing or whitespace-only origin settings produce a bogus list entry.
- Comma-separated origins aren't split and trimmed.
- Default HTTP CORS rejects cross-origin clients.
- Multiple configured origins reach the CORS middleware in the wrong shape.
- A malformed origin survives configuration instead of failing early.
- The unrestricted origin predicate rejects requests with no Origin header.
- A restricted origin list admits an outsider or a missing origin.
- A permitted WebSocket upgrade lacks its origin response header.
- A forbidden upgrade receives CORS headers.

## env/tests/tls.test.ts

- Certificate verification is disabled by default.
- Explicit `true` or `1` fails to enable the insecure option.
- Explicit `false` or `0` disables verification.
- Opting into insecure TLS fails to update Node's runtime setting.

## personalization/tests/browse-feed.test.ts

- Profile queries displace the current room song from the first browse source.
- Empty search history suppresses a usable profile channel source.
- Unrelated profile changes reset a feed session, or a changed search fails to reset it.
- A duplicate ID survives ranking or the preferred remaining candidate is lost.
- An all-duplicate batch returns content already shown.
- An empty room and profile advertise feed sources.
- A current room song is ignored when deciding if browsing is available.

## personalization/tests/profile-engagement.test.ts

- Engagement loses a channel boost or appends a newer video behind older ones.
- Replaying the same ID duplicates it in recents.
- Top channels come back in the wrong score order or lose their display spelling.
- Recent queries return the oldest entries or exceed the limit.
- An empty profile yields a phantom top channel.
- A channel-less video creates a bogus score or disappears from recent videos.

## personalization/tests/profile.test.ts

- Removing a search leaves differently capitalized copies behind.
- Clearing search history also wipes scores or recent videos.
- Recording whitespace creates a changed profile.
- Recording a repeated query duplicates the same mode or collapses its karaoke variant.
- History exceeds its cap or discards the newest query.
- Removing a blank query needlessly changes the profile reference.
- Whitespace or capitalization splits one channel into multiple keys.

## personalization/tests/rank-videos.test.ts

- The preferred video isn't promoted or the other two results swap order.
- An official MV outranks the matching karaoke beat in karaoke mode.
- Playing a video fails to give its channel three points or to record its ID.

## personalization/tests/suggestions.test.ts

- Remote suggestions displace the first local match or disappear entirely.
- Empty-prefix suggestions omit recent local queries.
- Capitalization differences produce duplicate suggestions.
- Blank local or remote entries survive blending.
- An unmatched prefix returns unrelated suggestions.
- A lowercase prefix misses an uppercase suggestion.

## room/tests/auto-play.test.ts

- Reconciliation discards the current song's valid pending candidate.
- Disabling autoplay leaves its candidate pending.
- Adding a queued song leaves the autoplay slot occupied.
- Changing songs retains the previous song's candidate.
- Stopping playback leaves a pending candidate.
- Accepting a suggestion loses its source-song ID or immediately enqueues it.
- Acceptance stores a live video, TikTok item, current song, or stale resolution.
- Acceptance writes into an occupied queue.
- Acceptance stores suggestions while autoplay is disabled.
- Finishing the matching song fails to promote its related video.
- A missing or different finished ID promotes another song's candidate.
- Promotion overrides a queued song or a disabled toggle.
- Merely selecting a video to promote mutates the room.
- The pending getter hides an available candidate or shows one for a missing room or occupied queue.

## room/tests/errors.test.ts

- A missing room yields the wrong error identity, code, or default message.
- A caller's more specific error message is discarded.

## room/tests/persisted-room-invalid.test.ts

- Restoring a null, numeric, or array root throws or creates a room.
- A null-prototype record with its own `__proto__` key cannot restore its room ID.

## room/tests/persisted-room.test.ts

- A missing or empty ID creates a room on restore.
- A legacy room is missing queue arrays, playback defaults, or numeric activity time.
- Restore loses a valid autoplay candidate or retains one without a video ID.
- Restoring a locked room drops host identity, participant role, or connections.
- A legacy participant without an agent flag isn't restored as non-agent.
- Negative volume survives restore or explicit playback and sharing settings get reset.
- A string root or numeric ID is accepted as a room.
- Non-array saved queues reach queue consumers unchanged.
- A blank saved caption language suppresses the default language.

## room/tests/playback-sync.test.ts

- An older sync position rewinds the current song.
- Equal or forward sync positions are discarded.
- Fractional positions in the same second are mistaken for backward sync.
- Small drift triggers a redundant playback store update.
- A required seek is suppressed because the time difference is small.
- Large drift is classified as a redundant update.
- Drift exactly at tolerance triggers an unnecessary seek.
- Drift beyond tolerance fails to correct the player.
- A paused clock advances or retains fractional seconds.
- A playing clock ignores elapsed time.
- Extrapolation returns negative playback time.
- A room's first time sample is never broadcast.
- A jump from the previous sample waits for the interval.
- A jump from the last broadcast is missed when neighboring samples are close.
- Small deltas never broadcast even after the interval.
- Frequent small changes flood the room with broadcasts.
- A backward jump fails the magnitude threshold because its delta is negative.
- Negative sync positions bypass zero clamping before comparison.
- Missing or mismatched video IDs allow a stale position onto the active song.

## room/tests/room.test.ts

- A four-digit ID with leading zeros is rejected.
- Short, long, mixed, missing, or empty room IDs pass validation.
- A fallback password displaces the actual trimmed room password.
- A blank room password hides a usable fallback.
- Missing passwords yield something other than an empty share password.
- A passwordless localized invite gets a malformed path or query.
- A password-protected invite loses or fails to trim its password.
- A whitespace password leaves a password parameter in the invite.

## room/tests/url.test.ts

- HTTP base normalization leaves a trailing slash.
- WebSocket conversion loses a path or selects an insecure scheme for HTTPS.
- A bare server base produces a socket URL without `/ws`.
- An existing socket path becomes `/ws/ws`.

## room/tests/validators-invalid.test.ts

- Malformed or non-string values in the invalid-ID table pass the room validator.

## tiktok/tests/parse-videos.test.ts

- A photo item is classified as live.
- An active live room is classified as recorded media.
- Missing video art drops photo or avatar fallback URLs.
- Live cover collection omits room or author artwork.
- Parsing a photo produces a live link or loses its slide count or cover.
- Parsing a live room yields a normal video URL or loses its cover.
- A general-search live user card loses its live URL, cover, or play count.
- Queue conversion turns a still photo into a timed or live video.
- A three-slide post loses its image count on the way into the queue.
- A live queue item acquires a duration or loses its live type.

## tiktok/tests/playwright-launch.test.ts

- Unset configuration requires a graphical display.
- The headed flag parser ignores `true` or `1`.
- Browser launch options invert headed mode or ignore its default.
- Container Chromium launches without the configured executable path.

## tiktok/tests/playwright-proxy.test.ts

- Unconfigured browsing attempts to use a proxy.
- A server-only proxy configuration emits bogus credentials.
- Authenticated proxy settings lose the username or password.
- Padded proxy settings reach the browser untrimmed.

## tiktok/tests/scroll-pagination.test.ts

- Scroll pagination attributes another keyword's general search response to the active search.

## tiktok/tests/search-config.test.ts

- Unset search configuration yields different limits or timings from the documented defaults.
- Search settings ignore the `VKARA_TIKTOK_SEARCH_*` overrides.

## tiktok/tests/search-response.test.ts

- The first-page matcher ignores a response for the requested keyword.
- A different keyword or later cursor is mistaken for the first page.
- A successful empty page or usable 203 response is discarded.
- A 403 without results is treated as usable.

## tiktok/tests/session-store.test.ts

- Changing keywords consumes another device slot or keeps the old search ID or videos.
- One device's session or search ID is reused by another.
- Load-more accepts a search ID from before a keyword reset.
- Capacity eviction loses the incoming session or fails to keep the store bounded.
- Idle sessions survive pruning beyond their TTL.

## tiktok/tests/thumbnails.test.ts

- Normalization keeps non-TikTok artwork alongside the CDN thumbnail.
- The picker selects a synthetic YouTube thumbnail over TikTok art.
- A room-synced TikTok video resolves to the wrong artwork.
- The TikTok resolver supplies art for a non-TikTok item.

## tiktok/tests/to-queue-video.test.ts

- Negative durations reach queue consumers.
- Short clips reported in seconds are divided by 1,000.
- Long search-result durations in seconds are mistaken for milliseconds.
- Millisecond payloads inflate clip lengths a thousandfold.
- A 2,680-second mixtape enters the queue with the wrong duration or label instead of `44:40`.
- A 180-second remix loses its duration or its zero-padded `03:00` label.

## tiktok/tests/video.test.ts

- Five photos produce a last slide index other than four.
- A smaller synced index hides available slides or metadata overrides a larger synced index.
- YouTube items lose live detection when handled by the shared video interface.
- TikTok items infer live status from missing metadata rather than their flag.
- A TikTok photo carousel is mistaken for another queue item type.

## url-commands/tests/build-url.test.ts

- A generated command link encodes fields the parser cannot recover.
- A non-origin base is accepted to construct a command link.
- An empty TV command emits a spurious query or loses `/tv`.
- An unapproved destination path becomes a command URL.
- Destructive extras are accepted into a generated command link.

## url-commands/tests/consume.test.ts

- A consumed token can be used twice in one store.
- A malformed token can be consumed or marked used.
- A generated token fails the parser's token format.
- First consumption fails to mark both stores or permits immediate replay.
- A token present in local storage is consumed again and written to session storage.
- Equivalent preferences get different intent hashes, or changing karaoke mode doesn't change the hash.

## url-commands/tests/parse.test.ts

- A valid password invite loses join fields or reports dropped keys.
- Invalid layout discards the search query or goes unreported.
- Unknown and reserved keys lose their distinct classifications.
- A password survives alongside the preferred join token.
- A queue mutation without a once token survives parsing.
- An overlong display name exceeds 40 characters.
- An expired queue mutation or its once token survives parsing.
- An empty query creates a command.
- Dropping an unguarded next command loses the room ID or fails to report the drop.
- Guarded queue and play commands lose their values or once token.
- Destructive or spoofed identity keys enter the command document.
- Invalid enum values survive parsing or discard unrelated valid fields.
- A nameless agent invite loses its room ID or agent flag.
- Expiry exactly at the current second blocks a still-valid mutation.

## url-commands/tests/serialize.test.ts

- Serialization drops the room, query, or unrelated extra parameter.
- Serialization leaks a password alongside a join token.
- Stripping command fields also removes the launch marker or unknown extras.

## validators/tests/http.schema.test.ts

- Valid YouTube search, suggestions, related, or embed-check requests are rejected.
- Valid playlist requests fail validation when limits are supplied or omitted.
- Empty requests pass schemas that require query or video fields.
- Malformed query, video-ID list, or playlist fields pass request validation.

## validators/tests/tiktok-http.schema.test.ts

- A first search with a device ID is rejected.
- A first search without a device ID is accepted.
- A continuation with a search ID is rejected.
- A continuation without a search ID is accepted.

## validators/tests/url-commands.schema.test.ts

- A no-op command document fails validation.
- A valid invite fails document validation.
- Short or mixed-character room codes are accepted.
- A three-character once token is accepted or an eight-character token rejected.
- Names retain outer spaces or a 41-character name passes validation.
- A reserved launch key is admitted into the strict document.

## youtube/tests/captions.test.ts

- Known caption codes or the default cease to validate.
- Unknown, empty, multiline, or overlong language codes pass validation.
- An empty track list produces a selection instead of null.
- An exact language match loses to another track.
- A regional preference misses another variant of the same language.
- An unavailable language fails to fall back to the first track.
- Whitespace around the preference prevents an exact match.

## youtube/tests/format.test.ts

- A sub-hour duration loses minute or second padding.
- An hour-plus duration drops or misformats the hour.
- Invalid durations render negative or nonnumeric time instead of `00:00`.
- Thousands and millions display the wrong magnitude or suffix.
- Nonpositive or unreadable view counts render something other than zero.
- Billions or small whole counts acquire incorrect suffixes or decimals.
- Fractional playback seconds round up instead of down.

## youtube/tests/parse-relative-upload.test.ts

- Numeric month and day labels lose their unit or count.
- `a year` or `an hour` fails to resolve to one unit.
- Streamed or premiered dates with abbreviated units fail to parse.
- Immediate-upload labels fail to normalize to `justNow`.
- Blank or unsupported labels produce fabricated ages, or zero days is discarded.

## youtube/tests/parse-view-count.test.ts

- Decimal K or M counts lose their scale.
- Vietnamese view labels lose their localized counts.
- Commas truncate a plain integer view count.
- An explicit no-views label is treated as unknown instead of zero.
- A digitless `watching` label produces a number rather than unknown.
- Empty input is treated as unknown rather than zero.
- Numeric coercion loses valid numbers or scaled text counts.
- Null, negative, or invalid inputs escape numeric coercion as nonzero values.
- A stale numeric field overrides a usable view label.
- Missing label text hides an available numeric count.
- A zero text count overwrites a positive numeric count.
- Bullet suffixes or watching labels corrupt the parsed count.
- An unknown suffix breaks digit-extraction fallback.

## youtube/tests/validators-invalid.test.ts

- A malformed or non-string entry in the video-ID table is accepted.
- An empty value, unrelated URL, or other garbage is accepted as a playlist.
- A long bare ID with an unrecognized prefix is accepted.

## youtube/tests/youtube-id.test.ts

- Standard 11-character IDs containing allowed punctuation are rejected.
- A channel, playlist, short, empty, or absent ID is accepted as a video ID.

## youtube/tests/youtube-live.test.ts

- An explicit live item is classified as recorded.
- Missing upload and duration metadata fails to trigger the live fallback.
- Ordinary VOD metadata triggers a false live badge.

## youtube/tests/youtube-playlist-details.test.ts

- A playlist containing videos isn't cacheable.
- A legitimately empty playlist isn't cacheable.
- A metadata-only fetch failure is cached as an empty playlist despite a positive count.

## youtube/tests/youtube-playlist-url.test.ts

- A mix fetch URL retains unwanted radio or autoplay parameters.
- A bare RDMM mix ID yields a fetch URL without the correct seed.
- A temporary TL playlist is rejected or treated as a mix.
- A standard PL list produces the wrong fetch endpoint or loses `playnext=1`.
- Seed extraction from an RDMM ID returns the wrong video.
- An invalid, short, or non-mix list ID produces a fabricated seed.
- Empty or whitespace playlist input doesn't raise the missing-input error.
- A malformed bare ID doesn't raise the invalid-ID error.
- A URL without a list parameter is accepted or misdiagnosed.

## youtube/tests/youtube-thumbnail.test.ts

- Merging upstream HQ artwork loses it or omits canonical endpoint sizes.
- A synthetic max-resolution URL displaces a signed upstream image of equal size.
- List and control surfaces select the wrong image slots.
- Sparse upstream artwork causes the large surface to request unavailable max resolution.
- No upstream art leaves the large surface without its SD fallback.
- Normalizing by video ID fails to populate multiple sizes including max resolution.
- Responsive image candidates lack their width descriptors.
- An HQ-only upstream result advertises a synthetic 1280w image.
- Large-image fallback doesn't start max, SD, HQ in that order.
- List fallback skips MQ or doesn't try HQ next.
- A 120px placeholder is accepted as successful non-default art.
- A genuine 120px default thumbnail is rejected as a placeholder.
- A failed max-resolution image doesn't advance to SD.
- A failed SD image doesn't advance to HQ.
- Exhausting the chain returns another URL and can retry indefinitely.

## youtube/tests/youtube-watch-videos.test.ts

- A multi-video URL reorders its video IDs.
- An uppercase URL scheme prevents recognition.
- Bare `youtube.com` is rejected for lacking `www`.
- A space, invalid token, or empty video list is parsed as playable.
- A long URL exceeds the 50-ID cap or preserves the wrong end of the list.
- An ordinary playlist URL is mistaken for a multi-video command.

## youtube/tests/youtube.test.ts

- A supplied channel array loses its entries during normalization.
- A legacy single-channel record isn't converted to a channel list.
- A legacy channel without verification isn't normalized to unverified.
- Missing channel data omits the unverified placeholder.
- A legacy field overrides a nonempty modern channel array.
- An empty modern array hides a valid legacy channel.
