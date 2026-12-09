# Room roles and host rules

Single source of truth for room roles and host rules in guest-session rooms. It describes the behavior on `main` after PRs #32 and #33 and the seat-persistence change (seats persist until an explicit Leave). Briefs and QA gates check against rules A–F.

Terms:

- **Seat**: a device's entry in `room.participants` plus its resume credential digest in `room.guestSession.seats`. A seat keeps its role while the device is offline, with no time limit. Only an explicit Leave, a kick, or deletion of the room removes it (rule F).
- **Owner seat**: the participant whose `deviceId === room.hostDeviceId`. In a TV-created room this is the TV. In a phone-created room it is the phone that created the room, or a live phone host that inherits `hostDeviceId` when that owner explicitly leaves. A host promoted later by rule C (on a join or resume) does not get `hostDeviceId`, so it is not an owner seat. Owner seats and other seats persist the same way; the owner seat only differs in that it cannot be kicked and always resumes as host.
- **Remote host**: a phone (not the TV, not an agent) with `role === 'host'`. A remote host counts as present while it is connected or while it still holds its seat, however long it has been offline (`apps/api/src/modules/room/guest-resume.ts:remoteHostSeatIsActive`).

## Rules

### A. Disconnect and reconnect never change roles

Disconnecting or reconnecting never changes any device's role, the TV included. A resume restores the exact role, no matter how long the device was offline.

Precedence with C: A covers disconnect and reconnect while the room still has a remote host seat. When a phone successfully resumes into a room with no remote host seat at all, rule C applies and wins. This precedence was approved with the PR #33 fix.

Why: a network drop is not a decision to give up the room.

Code: `apps/api/src/plugins/room-ws.plugin.ts` (`close` calls `leaveCurrentRoom` without `removeParticipant`), `apps/api/src/modules/room/room-service.ts:leaveCurrentRoom` (disconnect branch, no role change), `apps/api/src/modules/room/room-service.ts:joinRoomInternal` (resume path, no deadline).

### B. Only an explicit Leave Room voluntarily abandons the room

An explicit **Leave Room** is the only voluntary abandonment of the room. It deletes the device's participant entry and seat and revokes its resume credential on the server, for every device, the TV included. A returning device joins as a new device; its old token gets `RESUME_DENIED`.

The only other way a seat is removed, not by the device's own choice, is a kick (`apps/api/src/modules/room/room-service.ts:kickParticipant`). Deleting the room removes every seat (rule F).

Why: leaving is the user's explicit decision to give up the seat.

Code: `apps/api/src/modules/room/room-service.ts:leaveRoom` (`removeParticipant: true`), `apps/api/src/modules/room/room-service.ts:leaveCurrentRoom` (deletes the participant and its seat for every device), `apps/api/src/modules/room/room-service.ts:joinRoom` (fresh `deviceId` for a new join).

### C. Host handoff after an explicit leave, or on a join or resume when no remote host seat remains

After an explicit leave, if no remote host seat remains, connected or offline, or only the TV is host, a connected phone is promoted. The leave-time handoff skips promotion while any other remote host seat exists, so a connected member is not promoted past an offline host. The pick is deterministic: the earliest `joinedAt`, then the smallest `deviceId` by `localeCompare`. If no phone is present, the next phone to join or to successfully resume becomes host.

An offline phone host still holds its seat and counts as a remote host, so rule C promotes nobody while one exists, however long it has been offline, on a join, a resume or another device's explicit leave (including the phone owner's). Rule C only applies when no remote host seat exists at all, for example after the only phone host explicitly left or was kicked, or when only the TV is host.

Why: the phones can keep controlling the room after a host leaves, the same set of connected phones always gives the same result, and a host that only lost its network gets its room back.

Code: `apps/api/src/modules/room/room-service.ts:leaveCurrentRoom`, `apps/api/src/modules/room/guest-resume.ts:handOffRemoteHost`, `apps/api/src/modules/room/room-service.ts:maybePromotePhoneAfterExplicitLeaveGuestRoom`, `apps/api/src/modules/room/guest-resume.ts:promoteConnectedRemoteHostIfNone`, `apps/api/src/modules/room/guest-resume.ts:anyActiveRemoteHostSeat`, `apps/api/src/modules/room/room-service.ts:joinRoomInternal` (rule C on fresh join and resume).

### D. First phone in a TV-created room

In a TV-created room, the first phone gets host through the one-shot `tvBootstrapAvailable` grant. This applies both to auto-create and to the **Tạo phòng mới** button; both send `isTvClient: true`.

Why: the first phone can control a TV room no matter how the TV created it.

Code: `apps/api/src/modules/room/room-service.ts:createRoom` (`tvBootstrapAvailable: isTvClient`), `apps/api/src/modules/room/room-service.ts:joinRoomInternal` (consumes the grant), `apps/web/src/providers/websocket-provider.tsx` (`auto-create` boot plan), `apps/web/src/components/pages/tv/tv-lobby.tsx` and `apps/web/src/components/pages/youtube/TvRoomLobby.tsx` (lobby button), `apps/web/src/lib/tv-room-recovery.ts:buildTvLayoutCreateRoomMessage`.

### E. Automatic promotion gives one phone; manual co-host is allowed

Automatic promotion only happens when no remote host seat exists, connected or offline, and it promotes exactly one phone. Manual co-host via **Make host** is allowed and can give multiple `role=host` phones. On a phone owner's explicit leave, `hostDeviceId` moves only to a live phone host, otherwise it becomes `''`; a host promoted later by rule C gets no `hostDeviceId` and is not an owner. Seats are never pruned, owner or not (rule F). When the TV explicitly leaves, its seat is removed and `hostDeviceId` keeps the departed TV's id, which no seat can resume.

Why: automatic handoff should not create competing hosts, while a host may still choose to share control.

Code: `apps/api/src/modules/room/room-service.ts:joinRoomInternal` (TV bootstrap and rule C only promote when no remote host seat exists), `apps/api/src/modules/room/guest-resume.ts:promoteConnectedRemoteHostIfNone`, `apps/api/src/modules/room/room-service.ts:promoteParticipant` (**Make host** co-host, sent from `apps/web/src/components/room/participants-panel.tsx`), `apps/api/src/modules/room/room-service.ts:leaveCurrentRoom` (`hostDeviceId` move on a phone owner's leave).

### F. Seats persist until Leave, kick, or room deletion

A disconnected device of any kind (TV, phone owner, successor, rule-C host, member) keeps its seat and role with no time limit. There is no offline TTL, no resume deadline and no background prune. The cleanup job only drops dead connection ids from participants (`apps/api/src/modules/room/participant-policy.ts:pruneDeadConnections`); it never removes a participant or a seat. The owner can resume at any time while the room exists. An owner's explicit Leave never closes or deletes the room; while others are present the room continues as before.

Only two things delete a room, and with it every seat:

1. A host sends **closeRoom** (`apps/api/src/modules/room/room-service.ts:handleCloseRoom`, which calls `closeRoom` with `remove: true`).
2. The cleanup job releases a room that has had no connected client for longer than `EMPTY_ROOM_TIMEOUT` (default 3600 s, `packages/env/src/server.ts`). It runs every 10 minutes (`CLEANUP_CRON = '*/10 * * * *'`) and re-checks before closing that nobody reconnected (`apps/api/src/queues/cleanup.ts:cleanupInactiveRooms`).

Why: "mất mạng thì giữ chỗ; chủ động rời thì bỏ chỗ. Không cần đóng cả phòng nếu người khác vẫn đang dùng." (Giang). Losing the network keeps the seat, leaving gives it up, and the room is not closed while others still use it.

Code: `apps/api/src/modules/room/participant-policy.ts:pruneDeadConnections`, `apps/api/src/queues/cleanup.ts`, `apps/api/src/modules/room/room-service.ts:joinRoomInternal` (resume checks only the seat and its credential), `apps/api/src/modules/room/guest-resume.ts:remoteHostSeatIsActive`.

## Existing tests

Only existing tests are listed. Parameterized names are written as in the source (`%s` and `$duration` are filled in by the test runner).

| Rule | Scenario | Test file | Test name |
| --- | --- | --- | --- |
| A | TV disconnect and resume preserve all roles | `apps/api/tests/modules/room/room-service.test.ts` | `does not change roles when the TV disconnects and later resumes` |
| A | Phone host and member resume keep their roles | `apps/api/tests/modules/room/room-service.test.ts` | `preserves member and host roles when each phone resumes` |
| A | Bootstrap phone host resumes as host | `apps/api/tests/modules/room/room-service.test.ts` | `restores the bootstrap remote host on resume after a disconnect` |
| A, F | Phone owner stays resumable as host after a long disconnect; a join meanwhile stays member | `apps/api/tests/modules/room/room-service.test.ts` | `keeps the phone owner on disconnect and does not promote a join while the owner is away` |
| A, F | Owner resumes as host after a long offline period | `apps/api/tests/modules/room/room-service.test.ts` | `keeps the room owner as host when resuming after a long offline period` |
| A, F | Phone host resumes as host after 30 days offline, locked and unlocked | `apps/api/tests/modules/room/room-service.test.ts` | `resumes a phone host as host after a long offline period while the room is %s` |
| A, F | Member resumes as member after 30 days offline | `apps/api/tests/modules/room/room-service.test.ts` | `resumes a member as member after a long offline period` |
| A, F | Offline member resumes after a recorded or unrecorded disconnect | `apps/api/tests/modules/room/room-service.test.ts` | `resumes an offline member after a long %s` |
| B | Disconnect allows resume; explicit leave denies it | `apps/api/tests/modules/room/room-service.test.ts` | `resumes a disconnected remote into a locked TV room, but not after explicit leave` |
| B | TV explicit leave revokes the TV seat and credential; the room stays | `apps/api/tests/modules/room/room-service.test.ts` | `denies the TV resume token after the TV explicitly leaves` |
| B, C, E | Phone owner explicit leave revokes its seat; the oldest live phone is promoted and inherits `hostDeviceId` | `apps/api/tests/modules/room/room-service.test.ts` | `revokes the phone owner seat on explicit leave and promotes the oldest live human` |
| B | Phone owner explicit leave revokes its seat and credential | `apps/api/tests/modules/room/room-service.test.ts` | `denies the owner resume credential after an explicit leave` |
| C | Connected-phone pick: earliest `joinedAt`, `deviceId` tie-break | `apps/api/tests/modules/room/guest-resume.test.ts` | `picks the earliest live human remote with a deterministic tie break` |
| C | Connected-phone pick when no host seat remains | `apps/api/tests/modules/room/guest-resume.test.ts` | `promoteConnectedRemoteHostIfNone picks the earliest live phone when no seat remains` |
| C | An offline remote host counts only while it holds a seat | `apps/api/tests/modules/room/guest-resume.test.ts` | `remoteHostSeatIsActive requires a seat for offline remotes` |
| C | Next join after the phone owner left alone gets host | `apps/api/tests/modules/room/room-service.test.ts` | `gives host to a join after the phone owner explicitly left alone` |
| C | Next join or resume after the owner left with an offline member | `apps/api/tests/modules/room/room-service.test.ts` | `grants host on %s after the owner leaves an unlocked room with only an offline member` |
| C | Resume when only the TV is host gets host | `apps/api/tests/modules/room/room-service.test.ts` | `promotes a resuming member when the TV is the only host` |
| C | Locked room: last seated member resumes, becomes host, unlocks | `apps/api/tests/modules/room/room-service.test.ts` | `lets the last seated member resume and unlock after the phone owner leaves` |
| C | Two offline members: whichever resumes first becomes the only host | `apps/api/tests/modules/room/room-service.test.ts` | `makes the %s-joined member the only host when that member resumes first` |
| C | An offline host seat blocks promotion on resume | `apps/api/tests/modules/room/room-service.test.ts` | `keeps a resuming phone as member while an offline phone host holds its seat` |
| C, F | An offline host seat blocks promotion on join and resume after 30 days | `apps/api/tests/modules/room/room-service.test.ts` | `does not promote a joining phone while an offline phone host holds its seat` |
| C, F | An offline host seat blocks promotion on TV leave, after a brief or long outage | `apps/api/tests/modules/room/room-service.test.ts` | `does not promote phone2 on TV leave when phone1 has stale connectionIds after a $duration outage` |
| C | Phone owner Leave while another phone host is offline: no promotion, one host seat, the offline host resumes as host | `apps/api/tests/modules/room/room-service.test.ts` | `does not promote on a phone owner Leave while another phone host is offline, and that host resumes as host` |
| C | Phone owner Leave with no other host seat still promotes the oldest live phone, skipping an offline member | `apps/api/tests/modules/room/room-service.test.ts` | `still promotes the oldest live phone on a phone owner Leave when no other host seat exists` |
| D | Auto-created TV room: first phone gets host | `apps/web/tests/e2e/tv-first-phone-host.spec.ts` | `auto-created TV room` |
| D | **Tạo phòng mới** button: first phone gets host | `apps/web/tests/e2e/tv-first-phone-host.spec.ts` | `manual TV lobby create (Tạo phòng mới)` |
| D, E | Automatic bootstrap gives host to only one of two sequential first joins | `apps/api/tests/modules/room/room-service.test.ts` | `bootstraps only one remote host across two sequential first joins` |
| E | Manual co-host via **Make host** (`promoteParticipant`) | `apps/api/tests/modules/room/room-service.test.ts` | `locks admission, grants and revokes co-host control, then removes the participant` |
| F | Owner Leave with others present keeps the room, phone and TV owner | `apps/api/tests/modules/room/room-service.test.ts` | `keeps the room when the %s owner explicitly leaves while others are present` |
| F | Cleanup keeps offline participants and seats regardless of age | `apps/api/tests/queues/cleanup.test.ts` | `keeps offline participants and their seats however long they have been offline` |
| F | Dead sockets are dropped without removing seats | `apps/api/tests/modules/room/lock-participants.test.ts` | `keeps guest seats when stale sockets are discovered after restart` |
| F | Cleanup releases only rooms empty for longer than `EMPTY_ROOM_TIMEOUT` | `apps/api/tests/queues/cleanup.test.ts` | `prunes disconnected clients but releases only rooms past their empty grace period` |
| F | Cleanup every 10 minutes | `apps/api/tests/queues/cleanup.test.ts` | `schedules cleanup every ten minutes and propagates a queue registration failure` |

## How to change these rules

Any change to rules A–F needs Giang's approval. The PR that changes a rule must update this document in the same PR.
