# Room roles and host rules

Single source of truth for room roles and host rules in guest-session rooms. It describes the behavior on `main` after PRs #32 and #33. Briefs and QA gates check against rules A–F.

Terms:

- **Owner seat**: the participant whose `deviceId === room.hostDeviceId`. In a TV-created room this is the TV. In a phone-created room it is the phone that created the room, or a live phone host that inherits `hostDeviceId` when that owner explicitly leaves. A host promoted later by rule C (on a join or resume) does not get `hostDeviceId`, so it is not an owner seat.
- **Remote host**: a phone (not the TV, not an agent) with `role === 'host'`.
- **Grace**: the offline window of a disconnected seat, counted until `seat.offlineUntil`. When no disconnect was recorded and `offlineUntil` is missing, the deadline falls back to `participant.lastSeen + ttl` (`apps/api/src/modules/room/guest-resume.ts:remoteHostSeatIsActive`, `apps/api/src/modules/room/room-service.ts:joinRoomInternal`, `apps/api/src/modules/room/participant-policy.ts:pruneStaleParticipants`).

## Rules

### A. Disconnect and reconnect never change roles

Disconnecting or reconnecting never changes any device's role, the TV included. A resume within grace restores the exact role.

Precedence with C: A covers disconnect and reconnect while the room still has an active host. When a phone successfully resumes into a room with no active remote host, rule C applies and wins. This precedence was approved with the PR #33 fix.

Why: a network drop is not a decision to give up the room.

Code: `apps/api/src/plugins/room-ws.plugin.ts` (`close` calls `leaveCurrentRoom` without `removeParticipant`), `apps/api/src/modules/room/room-service.ts:leaveCurrentRoom` (disconnect branch, no role change), `apps/api/src/modules/room/room-service.ts:joinRoomInternal` (resume path).

### B. Only an explicit Leave Room voluntarily abandons the room

An explicit **Leave Room** is the only voluntary abandonment of the room. It revokes that seat's resume credential, so a returning device joins as a new phone.

Other ways a seat is removed, not by the device's own choice: kick (`apps/api/src/modules/room/room-service.ts:kickParticipant`) and prune (`apps/api/src/modules/room/participant-policy.ts:pruneStaleParticipants`, after the grace TTL).

Why: leaving is the user's explicit decision to give up the seat.

Code: `apps/api/src/modules/room/room-service.ts:leaveRoom` (`removeParticipant: true`), `apps/api/src/modules/room/room-service.ts:leaveCurrentRoom` (deletes the participant and its seat, except the TV owner seat), `apps/api/src/modules/room/room-service.ts:joinRoom` (fresh `deviceId` for a new join).

### C. Host handoff after an explicit leave, or on a join or resume when no active remote host remains

After an explicit leave, if no remote host remains, or only the TV is host, a connected phone is promoted. The pick is deterministic: the earliest `joinedAt`, then the smallest `deviceId` by `localeCompare`. If no phone is present, the next phone to join or to successfully resume becomes host. This also applies when a host's grace expired without a Leave: a phone that then joins or resumes finds no active remote host and becomes host.

Why: the phones can keep controlling the room after a host leaves, and the same set of connected phones always gives the same result.

Code: `apps/api/src/modules/room/room-service.ts:leaveCurrentRoom`, `apps/api/src/modules/room/guest-resume.ts:handOffRemoteHost`, `apps/api/src/modules/room/room-service.ts:maybePromotePhoneAfterExplicitLeaveGuestRoom`, `apps/api/src/modules/room/guest-resume.ts:promoteConnectedRemoteHostIfNone`, `apps/api/src/modules/room/room-service.ts:joinRoomInternal` (rule C on fresh join and resume).

### D. First phone in a TV-created room

In a TV-created room, the first phone gets host through the one-shot `tvBootstrapAvailable` grant. This applies both to auto-create and to the **Tạo phòng mới** button; both send `isTvClient: true`.

Why: the first phone can control a TV room no matter how the TV created it.

Code: `apps/api/src/modules/room/room-service.ts:createRoom` (`tvBootstrapAvailable: isTvClient`), `apps/api/src/modules/room/room-service.ts:joinRoomInternal` (consumes the grant), `apps/web/src/providers/websocket-provider.tsx` (`auto-create` boot plan), `apps/web/src/components/pages/tv/tv-lobby.tsx` and `apps/web/src/components/pages/youtube/TvRoomLobby.tsx` (lobby button), `apps/web/src/lib/tv-room-recovery.ts:buildTvLayoutCreateRoomMessage`.

### E. Automatic promotion gives one phone; manual co-host is allowed; owner seats are never pruned

Automatic promotion only happens when no ACTIVE remote host exists, and it promotes exactly one phone. Manual co-host via **Make host** is allowed and can give multiple `role=host` phones. Owner seats (TV, phone owner, and a live phone host that inherits `hostDeviceId` on the phone owner's explicit leave) are never pruned. On that leave, `hostDeviceId` moves only to a live phone host; a host promoted later by rule C gets `hostDeviceId=''`, is not an owner, and can expire and be pruned.

Why: automatic handoff should not create competing hosts, while a host may still choose to share control, and the owner keeps its seat while offline.

Code: `apps/api/src/modules/room/room-service.ts:joinRoomInternal` (TV bootstrap and rule C only promote when no active remote host exists), `apps/api/src/modules/room/guest-resume.ts:promoteConnectedRemoteHostIfNone`, `apps/api/src/modules/room/room-service.ts:promoteParticipant` (**Make host** co-host, sent from `apps/web/src/components/room/participants-panel.tsx`), `apps/api/src/modules/room/participant-policy.ts:pruneStaleParticipants` (skips the owner seat, `deviceId === room.hostDeviceId`).

### F. Grace and pruning (current behavior)

The offline TTL is 5 minutes when the room is unlocked and 24 hours when it is locked. Cleanup runs every 10 minutes. A resume attempt for a pruned seat returns `RESUME_DENIED`. In the window between expiry and prune, an expired host no longer counts as an active host. Rule C then applies to a phone that joins or resumes, even though no Leave happened (see C).

Why: locked rooms give offline guests longer to return, and an expired host seat must not block a handoff while cleanup is pending.

Code: `apps/api/src/modules/room/participant-policy.ts:staleParticipantTtlMs` (`STALE_PARTICIPANT_TTL_MS`, `STALE_PARTICIPANT_LOCKED_TTL_MS`), `apps/api/src/queues/cleanup.ts` (`CLEANUP_CRON = '*/10 * * * *'`), `apps/api/src/modules/room/participant-policy.ts:pruneStaleParticipants`, `apps/api/src/modules/room/room-service.ts:joinRoomInternal` (resume deadline), `apps/api/src/modules/room/guest-resume.ts:remoteHostSeatIsActive`.

## Existing tests

Only existing tests are listed. Parameterized names are written as in the source (`%s` is filled in by the test runner).

| Rule | Scenario | Test file | Test name |
| --- | --- | --- | --- |
| A | TV disconnect and resume preserve all roles | `apps/api/tests/modules/room/room-service.test.ts` | `does not change roles when the TV disconnects and later resumes` |
| A | Phone host and member resume keep their roles | `apps/api/tests/modules/room/room-service.test.ts` | `preserves member and host roles when each phone resumes` |
| A | Bootstrap phone host resumes within grace as host | `apps/api/tests/modules/room/room-service.test.ts` | `restores the bootstrap remote host on resume within offline grace` |
| A, F | Phone owner stays resumable as host after disconnect past the TTL | `apps/api/tests/modules/room/room-service.test.ts` | `keeps the phone owner on disconnect and does not promote a join while the owner is away` |
| B | Disconnect allows resume; explicit leave denies it | `apps/api/tests/modules/room/room-service.test.ts` | `resumes a disconnected remote into a locked TV room, but not after explicit leave` |
| B, C, E | Phone owner explicit leave revokes its seat; the oldest live phone is promoted and inherits `hostDeviceId` | `apps/api/tests/modules/room/room-service.test.ts` | `revokes the phone owner seat on explicit leave and promotes the oldest live human` |
| B | Phone owner explicit leave revokes its seat and credential | `apps/api/tests/modules/room/room-service.test.ts` | `denies the owner resume credential after an explicit leave` |
| C | Connected-phone pick: earliest `joinedAt`, `deviceId` tie-break | `apps/api/tests/modules/room/guest-resume.test.ts` | `picks the earliest live human remote with a deterministic tie break` |
| C | Connected-phone pick when no host seat remains | `apps/api/tests/modules/room/guest-resume.test.ts` | `promoteConnectedRemoteHostIfNone picks the earliest live phone when no seat remains` |
| C | Next join after the phone owner left alone gets host | `apps/api/tests/modules/room/room-service.test.ts` | `gives host to a join after the phone owner explicitly left alone` |
| C | Next join or resume after the owner left with an offline member | `apps/api/tests/modules/room/room-service.test.ts` | `grants host on %s after the owner leaves an unlocked room with only an offline member` |
| C | Resume when only the TV is host gets host | `apps/api/tests/modules/room/room-service.test.ts` | `promotes a resuming member when the TV is the only host` |
| C | Locked room: last seated member resumes, becomes host, unlocks | `apps/api/tests/modules/room/room-service.test.ts` | `lets the last seated member resume and unlock after the phone owner leaves` |
| C | Two offline members: whichever resumes first becomes the only host | `apps/api/tests/modules/room/room-service.test.ts` | `makes the %s-joined member the only host when that member resumes first` |
| C | A grace host still blocks promotion | `apps/api/tests/modules/room/room-service.test.ts` | `keeps a resuming phone as member while an offline phone host is in grace` |
| D | Auto-created TV room: first phone gets host | `apps/web/tests/e2e/tv-first-phone-host.spec.ts` | `auto-created TV room` |
| D | **Tạo phòng mới** button: first phone gets host | `apps/web/tests/e2e/tv-first-phone-host.spec.ts` | `manual TV lobby create (Tạo phòng mới)` |
| D, E | Automatic bootstrap gives host to only one of two sequential first joins | `apps/api/tests/modules/room/room-service.test.ts` | `bootstraps only one remote host across two sequential first joins` |
| E | Owner seat kept while an expired guest seat is pruned | `apps/api/tests/modules/room/lock-participants.test.ts` | `does not extend an already expired guest seat when stale sockets are discovered after restart` |
| E | Manual co-host via **Make host** (`promoteParticipant`) | `apps/api/tests/modules/room/room-service.test.ts` | `locks admission, grants and revokes co-host control, then removes the participant` |
| F | Unlocked TTL is 5 minutes | `apps/api/tests/modules/room/lock-participants.test.ts` | `uses the short TTL when unlocked` |
| F | Locked TTL is 24 hours | `apps/api/tests/modules/room/lock-participants.test.ts` | `uses the extended TTL while locked` |
| F | Cleanup every 10 minutes | `apps/api/tests/queues/cleanup.test.ts` | `schedules cleanup every ten minutes and propagates a queue registration failure` |
| F | Expired credential denied before prune | `apps/api/tests/modules/room/room-service.test.ts` | `expires offline member credentials at the grace deadline after a %s` |
| F | Expired host with stale sockets no longer blocks a TV-leave handoff | `apps/api/tests/modules/room/room-service.test.ts` | `promotes phone2 on TV leave when phone1 has stale connectionIds past offline grace` |
| G2 | Owner resumes as host after the offline grace deadline | `apps/api/tests/modules/room/room-service.test.ts` | `keeps the room owner as host when resuming after the offline grace deadline` |

## Known gaps vs code (pending Giang)

The rule text above is unchanged. These gaps are open until Giang decides.

- **G1. TV owner credential after an explicit Leave.** The server keeps the TV owner's resume credential after an explicit Leave: `apps/api/src/modules/room/room-service.ts:leaveCurrentRoom` keeps the TV owner seat (`keepTvOwnerSeat`). Only the web client clears its stored credential (`apps/web/src/providers/websocket-provider.tsx`, `leftRoom` handler calls `clearTvBootCredentialsAfterExplicitLeave`), so the old token still resumes as host on the server.
- **G2. Owner seats never expire.** Owner seats are the TV, the phone owner, and a live phone host that inherits `hostDeviceId` on a phone owner's explicit leave. A host promoted later by rule C does not get `hostDeviceId` (`hostDeviceId=''`), is not an owner, and can expire and be pruned (`apps/api/src/modules/room/room-service.ts:leaveCurrentRoom`, `apps/api/src/modules/room/guest-resume.ts:remoteHostSeatIsActive`, `apps/api/src/modules/room/participant-policy.ts:pruneStaleParticipants`). Non-owner hosts get pruned after their TTL. This asymmetry is open. F's "an expired host no longer counts as an active host" does not apply to owner seats.

## How to change these rules

Any change to rules A–F needs Giang's approval. The PR that changes a rule must update this document in the same PR.
