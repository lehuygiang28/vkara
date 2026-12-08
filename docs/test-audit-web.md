# Web test audit

Paths are relative to `apps/web/tests`. Within each file, each bullet describes the bug caught by the corresponding test, in declaration order. Parameterized cases are listed together with their inputs.

## components/room-lock-controls.test.ts
- In an unlocked room, a co-host cannot lock the room or a member sees the lock control.
- In a locked room, a co-host cannot unlock it or a member sees the unlock control.
- A host sees a lock toggle after leaving the room.

## hooks/error-boundary-recovery.test.ts
- Errors with a server digest get grouped under the wrong recovery key.
- Repeated failures never escalate from soft reset to hard recovery.
- An unrelated error inherits an exhausted retry budget.
- A reset loses the attempt count in session storage.

## hooks/publish-auto-play-candidate.test.ts
- A timed-out embed check prevents retry or publishes the candidate twice.
- Cancelling an in-flight check still publishes a song.

## lib/active-playback-position.test.ts
- A usable player's fractional time is reported instead of whole seconds.
- A detached iframe supplies playback time instead of the room clock.

## lib/agent-invite-instructions.test.ts
- The Vietnamese invite loses the onboarding URL or room code.
- The English invite loses the onboarding URL or room code.
- A password-protected invite omits the host's password.
- A passwordless invite drops the join token.

## lib/cabinet.test.ts
- Removal deletes the wrong saved song or changes the list for an absent ID.
- Saving with space available or saving a duplicate falsely reports eviction.
- Adding a saved ID duplicates or reorders the song.
- A capacity eviction goes unreported or is attributed to a previously saved ID.
- A newly toggled song appears below older saves.
- A second toggle leaves the song saved.
- Toggling at capacity drops a newer song instead of the oldest.
- Loading duplicates keeps the wrong title or admits an ID-less entry.
- Loading a TikTok photo post loses its image count.
- A malformed type field prevents loading the valid sibling row.
- An object masquerading as a list produces cabinet entries.
- Loading an oversized cabinet retains entries beyond the limit.

## lib/copy-text-to-clipboard.test.ts
- Copy reports success without writing the requested text.
- A browser without the clipboard API reports success or throws.
- A rejected clipboard write escapes instead of reporting failure.

## lib/countdown-ring-progress.test.ts
- The ring fills backwards or misses full progress on the last tick.
- Late or early ticks draw progress outside the ring's range.

## lib/creator-credit.test.ts
- Published structured data omits or misattributes the application creator.

## lib/curated-catalog-label.test.ts
- Known catalog IDs display raw keys instead of their supplied labels.
- An unknown catalog renders without its ID as a fallback.

## lib/curated-playlist-thumbnail.test.ts
- A real playlist thumbnail is discarded.
- A synthetic video thumbnail for a playlist ID hides the first usable video image.
- Missing playlist details produce a bogus thumbnail.

## lib/device-label.test.ts
- Automatic naming overrides the user's chosen name.
- An unnamed iPhone is not identified from its user agent.
- A TV connection is labeled like a phone.
- A real device name is mistaken for a generated placeholder or vice versa.

## lib/experiments-runtime.test.ts
- A ready API flag is ignored without a build override.
- Experimental UI enables before config loads.
- Development cannot enable the build override.
- A production build override takes precedence over the API flag.

## lib/format-playback-time.test.ts
- A short track displays an hour field or unpadded seconds.
- An hour-long track loses its hour or minute padding.
- Fractional or negative positions appear in the clock.

## lib/layout-mode.test.ts
- The TV breakpoint selects the wrong layout at either edge.
- Resizing overrides the user's explicit layout.
- Automatic layout ignores viewport width.
- The viewport overrides a session URL layout choice.
- A zero-width viewport discards the stored layout.

## lib/llms-txt.test.ts
- Published onboarding instructions contain placeholders or wrong deployment endpoints.
- Proxy requests advertise the internal origin.
- Local onboarding points to the frontend port for API calls.
- A relative API configuration yields unusable self-hosted endpoint URLs.

## lib/locale-path.test.ts
- Unsupported locale codes are accepted or supported ones rejected.
- The default public root acquires a redundant prefix.
- Removing a locale loses the path or fails on a locale-only root.
- Removing a locale consumes an ordinary first path segment.
- A concatenated locale prefix survives path cleanup.
- Switching an English path to Vietnamese leaves the English prefix.
- An English route or root lacks its prefix.
- Shared links lead to the wrong language root.

## lib/persisted-storage.test.ts
- Legacy room settings load without caption or QR defaults.
- A room with no ID is restored.
- An ID/password-only save cannot produce a usable cold-rejoin room.
- Migrating legacy YouTube state restores stale playback or leaves the old version.
- Invalid JSON crashes hydration or loses the quarantined original.
- An unreadable primary blob hides a valid previous save.
- A malformed write overwrites good state.
- A failed write destroys the previous primary value.
- Legacy key migration loses the value or leaves the alias active.
- An alias collides with an already populated current key.
- A missing primary key is not restored from backup.
- A malformed backup is returned as valid state.
- Repeated corruption overwrites the first diagnostic copy.
- JSON arrays or null bypass quarantine because they parse successfully.
- Failed removal during quarantine throws or loses the diagnostic copy.
- Failure to repair the primary key prevents reading a valid backup.
- A corrupt primary contaminates the backup during the next save.
- Saving identical backup data consumes another storage write.
- Backup quota failure discards a successful primary write.
- Removing a key leaves a backup that resurrects deleted state.
- Missing browser storage crashes read, migration, write, or removal.
- Personalization migration keeps malformed videos or loses valid history.
- Migration drops valid channel scores or restores malformed personalization state.
- A parseable primary envelope with no state hides a usable backup.
- A stateless envelope replaces a usable backup.
- Access-denied storage getter crashes persistence operations.
- Current-version non-YouTube data changes on read.
- Empty or ID-less video records survive normalization.
- Valid source, live status, photo count, or video defaults are lost on restore.
- Invalid source and image count survive normalization.

## lib/queue-action-feedback.test.ts
- A batch add shows no success when a later tracked song enters the room.
- An unrelated queue change falsely confirms a pending add.

## lib/recovery-phase-label.test.ts
- Vietnamese recovery screens show the wrong phase message.
- English recovery screens show the wrong phase message.
- Missing or unsupported locale yields no English retry message.

## lib/remote-gesture-sync.test.ts
- A remote volume update interrupts a local drag.
- A stale volume echo snaps the slider back before acknowledgment.
- A different client's volume change is indefinitely ignored.
- The final drag position is replaced by a stale intermediate volume.

## lib/room-payload.test.ts
- Blank scans produce a room.
- Four-digit room codes fail when surrounded by whitespace.
- Short or alphabetic bare codes become rooms.
- Scanning an invite imports unrelated URL commands.
- An HTTPS invite loses its room or password.
- A relative invite fails without an explicit origin.
- A URL with a short room ID passes validation.
- Compact invites lose colons in passwords or reject uppercase scheme names.
- Incomplete compact invites produce room IDs.
- Scanning a generated QR loses the original password or ID.
- A passwordless QR gains a spurious password separator.
- Non-invites produce rooms: script URL, data URL, short or long compact ID, bare query, NULs, emoji, or 10,000 letters.
- A `room` query parameter is misread as `roomId`.
- A valid self-hosted invite is rejected by a hostname restriction.

## lib/room-queue.test.ts
- A different song is marked playing or the active song is not considered in-room.
- No room is treated as containing or playing a song.
- A queued song is shown as playing or absent.
- An empty video ID matches a room entry.

## lib/room-resume.test.ts
- One room reads another's credential or stale cleanup erases a newer one.
- Browser storage retains malformed credentials or fails to clear a matching one.
- Denied storage operations break credential lookup or cleanup.

## lib/room-session-lifecycle.test.ts
- Leaving stale room state retains the player, room, or rejoin password.
- Clearing a TV session immediately allows automatic room creation.

## lib/speech-recognition.test.ts
- English or Vietnamese recognition requests the wrong speech locale.
- Unsupported app languages fail to fall back to English recognition.
- Server-side capability detection reports browser speech support or throws.

## lib/tiktok-host-store-selectors.test.ts
- Playing TikTok state yields unstable selector snapshots or the wrong active ID.
- YouTube playback activates TikTok host guards.
- Photo synchronization targets a TikTok video or misses a photo post.
- An absent room exposes active TikTok playback.

## lib/tiktok-playback-sync.test.ts
- The embed URL ignores the requested caption setting.
- A paused embed's estimated position continues advancing.
- A late time tick moves the playing timeline backwards.
- A final post-pause tick fails to correct the captured position.
- The ended event fails to advance a video.
- A photo post ends automatically when its music ends.
- A video reaching its reported duration fails to advance without an ended event.
- Embed image changes leave the remote photo index stale.
- Photo navigation fails to send the requested index to the iframe.
- Previous-image navigation sends a negative index.
- An image request before embed readiness is lost or sent too early.

## lib/tiktok-room-playback.test.ts
- Visible-tab play is rejected or broadcasts an unwanted pause.
- Hidden-tab play leaves the room playing instead of broadcasting its paused position.
- Pausing leaves the room clock or play flag stale.
- A requested background resume forgets which video to resume.
- Returning to the foreground fails to resume the remembered video and room.
- Returning to the foreground undoes a manual pause.
- Repeated background pause rebroadcasts or discards resume intent.

## lib/translate-dom-guard.test.ts
- Removing translated text throws or leaves its wrapper attached.
- Nested translation wrappers survive removal.
- Removing a foreign node detaches it from its actual parent.
- Guarded removal stops detaching legitimate children.
- Inserting before translated text throws or inserts on the wrong side of the wrapper.
- A foreign insertion anchor incorrectly attracts a new node.
- Normal insertion no longer places the new child before its anchor.

## lib/tv-polyfills.test.ts
- Old TVs without plural rules cannot select a fallback category.
- Native plural rules are replaced and lose native singular behavior.
- Legacy media-query listeners fail to attach or detach.
- Native media-query event registration is overwritten.
- Mixed fulfilled and rejected promises do not settle independently on old engines.
- Engines with native `allSettled` get a substitute.
- Non-iterable input fails to reject with a type error.
- Iterator failure escapes instead of rejecting the returned promise.
- Loading TV compatibility code replaces DOM mutation methods.

## lib/tv-room-recovery.test.ts
- TV recreation loses the previous ID, password, queue or autoplay preference.
- A remote recreates a missing room or a TV recreates an intentionally closed one.
- An incorrect password or unrelated room event triggers recreation.
- A nonexistent or ID-less room produces a recovery snapshot.
- Remote layout is classified as TV or player layout as remote.

## lib/tv-spatial-nav.test.ts
- Tizen's unidentified Back key is ignored.
- A misleading key name overrides the remote's hardware code.
- Desktop Escape is lost when no TV code matches.
- Media key codes resolve to the wrong player actions.
- Long-press Exit is not recognized.
- Ordinary keyboard input is swallowed by remote-key normalization.
- Hardware Back is not accepted by the back-action guard.
- Named browser back keys cannot dismiss the current view.
- Exit triggers back navigation instead of exiting.
- Media keys do not activate media actions or reveal controls.
- Hardware arrows or Enter do not count as navigation.
- Typing an ordinary letter triggers media or back actions.

## lib/url-command-consume.test.ts
- A command is marked consumed without browser storage to record it.

## lib/url-command-policy.test.ts
- An anonymous next-track command is authorized.
- A search-only document is treated as a room mutation.
- Mutations execute without a nonce, room identity or display name.
- Commands mutate a room other than the intended one.
- URL session preferences override a dedicated TV's settings.
- An expired action executes from a retained snapshot.

## lib/url-command-strip.test.ts
- Secret cleanup drops launch or unrelated parameters, or leaves credentials visible.
- Failed join cleanup removes the room ID needed for retry.
- One-shot actions remain replayable or session search is lost.
- A successful join leaves the room ID in the replacement URL.
- Persisted room state strips identity before the live session is ready.
- A different live room causes premature invite cleanup.
- A matching joined session fails to strip identity.

## lib/video-list-layout.test.ts
- An empty list reserves row space.
- Estimated stack height adds a trailing gap or misses inter-row spacing.
- A partial-viewport skeleton ignores its fraction or minimum row count.
- A full-viewport skeleton leaves uncovered space.

## lib/video-provider.test.ts
- Disabled experiments leave TikTok active.
- Enabled experiments ignore the saved provider.
- Reconciliation unnecessarily clears an allowed TikTok preference.
- Disabling experiments leaves TikTok persisted.
- Provider fallback displays stale TikTok results instead of searching YouTube.
- A user can select TikTok while experiments are disabled.

## lib/youtube-captions.test.ts
- An iframe caption entry loses its language or display metadata.
- A caption track without a usable language code appears in the picker.
- A track without a display name loses its available fallback label.
- The picker ignores an exact requested language match.
- An unmatched language leaves the player without the available default track.
- A partial iframe API is treated as capable of caption control.

## lib/youtube-embed-locale.test.ts
- The YouTube iframe receives the wrong regional language parameter.

## lib/youtube-playback-sync.test.ts
- Switching tracks in a playing room only cues the new song.
- Switching tracks in a paused room autoplays it.
- A paused embed stays paused while the room plays.
- A playing embed ignores the room's pause.
- A detached iframe receives playback commands.
- An already paused embed receives another pause command.
- An already playing embed receives another play command.
- Buffering triggers another play command.
- A local playback update echoes back before suppression is cleared.
- Suppression ends while a user seek is still pending.
- A pre-seek update moves the timeline before the target arrives.
- A second seek accepts an echo at the previous seek's confirmed position.
- A remote stays at the requested target when the TV continued from the origin.
- A large forward jump bypasses broadcast suppression.
- Suppression rejects an intentional seek on the active track.
- A previous track's position overwrites a reset timeline.
- A time update for another video moves the playing track.
- Buffering is mistaken for an explicit play intent or pause.
- Player-reported playing and paused states produce the wrong active flag.
- A missing or detached iframe is considered usable.
- An attached iframe is incorrectly rejected.
- An embed without quality controls throws during setup.
- The player skips high resolution when offered.
- A player without highres misses its available 1080p fallback.

## store/cabinet-store-sync.test.ts
- Another tab's new cabinet order does not reach the open tab's list and saved IDs.
- An identical cross-tab list unnecessarily changes the saved-ID snapshot.
- Deleting the storage key leaves stale songs visible in another tab.
- A read exception empties a valid in-memory cabinet.
- A late deletion event clears a cabinet that has already been restored.
- An unrelated storage event changes the saved-ID snapshot.
- An unreadable cross-tab write leaves stale songs visible.

## store/cabinet-store.test.ts
- Toggling twice leaves the song or its saved indicator behind.
- Clearing the cabinet leaves songs or saved indicators behind.
- A corrupt primary save hides a usable backup cabinet.
- Saving locally overwrites a song another tab just added.
- Removing locally drops unrelated songs another tab just added.
- Hydration retains corrupt rows or indexes their IDs as saved.
- Saving with a missing key discards songs still held in memory.
- A persisted envelope without videos is treated as valid song data.
- A racing write silently overwrites the other tab's list instead of retrying.
- A parse exception prevents saving songs still in memory.

## store/curated-store.test.ts
- Closing a preview opened from import fails to return to import.
- Importing everything unexpectedly reopens the import panel.
- Switching remote tabs leaves the import panel open.
- Switching tabs leaves a stale curated preview or active list selected.

## store/room-rejoin-secret-store.test.ts
- A committed password cannot be read for its own room or leaks to another room.
- An empty password is stored as a credential.
- Forgetting a room leaves its password available.
- Rejoining before commit cannot access the pending password.
- Recommitting a changed password returns the old password.
- A store subscriber cannot select the room's saved password.

## store/url-command-store.test.ts
- URL cleanup drops credentials before join or retains them after the room ID disappears.
- Switching invite rooms carries the previous room's secrets forward.
- Merging a snapshot resurrects a spent join token.

## store/websocket-resume.test.ts
- Resume proof leaks into UI or retry state, or a new join is sent before leave confirmation.
- After reconnect, an already committed leave blocks admission; a not-yet-committed leave is not retried. Either outcome can erase a newer credential.

## store/youtube-store-persist.test.ts
- Persistence loses room identity or restores stale player, queue, or playback state.
- A session-only URL layout preference survives the session.
- A detached player prevents the store from accepting remote playback time.
