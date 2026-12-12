## ADDED Requirements

> **Superseded seat lifetime.** The offline seat expiry in earlier drafts of this spec (five minutes unlocked, 24 hours locked) was superseded by the persistent-seat policy in [PR #35](https://github.com/lehuygiang28/vkara/pull/35). Seats and roles persist while a device is disconnected, with no time limit, until an explicit Leave, a kick, or deletion of the room. [docs/room-roles.md](../../../../../../docs/room-roles.md) is the source of truth for seat and role rules.

### Requirement: Guest membership is independent of the socket

The server MUST assign a room-local public participant ID and issue a private, cryptographically random 256-bit resume credential after admission. A verified resume MUST reattach to the same participant and use its current server-side role without granting any new privilege. An existing seat MUST NOT be recovered from a public ID or room password alone. A valid existing seat MAY resume through the room lock without repeating the original password or agent join credential.

#### Scenario: Reconnect to a locked password-protected room

- **WHEN** an admitted guest reconnects with a different socket and presents valid proof for that room
- **THEN** the server attaches the new socket to the same seat and role with no duplicate participant or password prompt

#### Scenario: An unverified reconnect claims a known participant ID

- **WHEN** a connection supplies a public participant ID without valid private proof
- **THEN** no existing seat is attached, no binding changes, and lock and privilege checks are not bypassed

### Requirement: Room ownership does not change automatically

The creator MUST remain the primary host while its seat exists, including while offline, for as long as the room exists. Disconnect, reconnect, fresh join, and cleanup MUST NOT replace or demote the primary host. The only voluntary end of the primary seat is the creator's explicit Leave, which never closes or deletes the room while other participants remain; on a phone owner's Leave the primary-host ID moves only to a connected phone that holds host, otherwise it is empty. New co-hosts MUST be appointed explicitly except for the one-time TV bootstrap and explicit-leave handoff below. Co-hosts MUST NOT kick or demote the owner. Any currently attached host or co-host MUST be allowed to close or unlock the room; a member or an outdated binding MUST NOT authorize either action. Room deletion is unchanged: a host's close request, or cleanup after `EMPTY_ROOM_TIMEOUT` with no connected client.

#### Scenario: Owner returns after being offline

- **WHEN** the owner returns with valid proof while the original room still exists, however long it was offline
- **THEN** the same primary host seat is restored and no other participant is promoted or demoted

#### Scenario: A sibling tab remains connected

- **WHEN** one of two sockets attached to the primary host seat disconnects
- **THEN** only that socket is detached and the primary is unchanged

#### Scenario: A guest joins while the owner is offline

- **WHEN** a guest joins while the owner is offline and does not qualify for the one-time TV bootstrap
- **THEN** the guest remains a member unless explicitly appointed and an existing co-host stays a co-host

### Requirement: Explicit leave hands off the last non-TV controller

When a non-TV human host explicitly leaves and no other non-TV human host seat remains, connected or offline, the server MUST promote the earliest-joined connected non-TV, non-agent member to co-host in the same committed operation as the departure. Ties MUST be resolved by stable participant ID. An offline host that still holds its seat is still a host, so the handoff MUST NOT promote anyone while one exists. A connected TV host does not prevent this handoff and retains its existing authority as a fallback. If no eligible member remains, the server MUST NOT promote anyone; the next phone to join or resume while no host seat exists becomes host. Transport loss, kick, demotion, and cleanup MUST NOT trigger this handoff. The operation MUST NOT change ownership or reopen TV bootstrap.

#### Scenario: Last remote co-host leaves a TV room

- **WHEN** the only remote co-host explicitly leaves and the room has an attached TV owner and eligible members
- **THEN** the earliest eligible connected member becomes co-host and the TV remains primary host

#### Scenario: An offline co-host holds its seat when the owner leaves

- **WHEN** a phone owner explicitly leaves while another phone host is offline and still holds its seat, and a connected member is present
- **THEN** no member is promoted, exactly one host seat remains, and the offline host resumes as host

#### Scenario: No handoff on a network interruption

- **WHEN** the last remote host loses its last socket without explicitly leaving
- **THEN** no member is promoted and the host can resume under the normal credential rules

### Requirement: TV room grants its first human remote co-host once

For a TV-created room, the first fresh, successfully admitted non-TV, non-agent participant other than the owner MUST receive co-host permissions. Normal password and lock admission MUST apply before the grant. The grant and the record that it was used MUST commit atomically with admission. Reconnecting, leaving, kicking, or demoting the recipient MUST NOT reopen the grant. The TV creator MUST remain primary host.

#### Scenario: Two human remotes join a TV room concurrently

- **WHEN** both pass admission to a TV-created room with an unused grant
- **THEN** only the first committed eligible admission receives co-host permissions and the TV remains primary host

#### Scenario: An ineligible connection arrives first

- **WHEN** another TV, an agent, or a client that fails admission arrives before the first eligible remote
- **THEN** that connection does not receive or consume the grant

#### Scenario: The first remote ends the session while the TV is offline

- **WHEN** the attached co-host sends a close request while the TV owner is offline
- **THEN** the original room is closed and both devices' resume credentials stop working

#### Scenario: A former co-host attempts to close the room

- **WHEN** a co-host's demotion or removal commits before its close request
- **THEN** the close request is rejected and the room remains open

### Requirement: Resume authority persists until leave, kick, or room deletion

A seat, its role, and its resume credential MUST persist while the device is disconnected, with no offline time limit, for every kind of device (TV, phone owner, co-host, member). Resume MUST fail only after an explicit Leave, after kick, or after the room is deleted. An explicit Leave MUST revoke the seat and its resume credential on the server for every device, the owner and the TV included. The owner MUST be able to resume at any time while its seat exists. Room deletion is unchanged: a host's close request, or cleanup after `EMPTY_ROOM_TIMEOUT` with no connected client. Credentials MUST stop working at room deletion, and MUST NOT authorize access to a new room using the same code. A failed attempt MUST leave memberships unchanged. Concurrent resume, eviction, and cleanup MUST NOT revive a revoked seat or detach a different live socket.

#### Scenario: Old credential after leave, kick, room deletion, or code reuse

- **WHEN** the former participant presents an otherwise well-formed but invalidated credential
- **THEN** the API rejects restoration without exposing why or creating a new participant

#### Scenario: Resume after a long disconnect

- **WHEN** a host or member that lost its connection returns with valid proof after any length of time while the room exists
- **THEN** it resumes with the same seat and role, and an offline host seat does not cause anyone else to be promoted

#### Scenario: The TV leaves explicitly

- **WHEN** the TV explicitly leaves while other participants remain
- **THEN** the room continues and the TV's old credential is denied

### Requirement: Joining another room requires a separate leave

A bound socket MUST NOT create, join, or resume another room before leaving its current room. The server MUST reject such an attempt without leaving the current room or consuming a destination invite. The client MUST wait for confirmed leave before starting a new admission. On confirmed leave by any device, the TV and the owner included, the server MUST revoke the seat credential and its attached sockets, and the client MUST delete the matching saved credential.

#### Scenario: The next join fails after leave

- **WHEN** the user successfully leaves room A and their subsequent join to room B is denied
- **THEN** the client remains in the lobby and MUST NOT automatically reattach to A

### Requirement: Resume credentials are private

The production transport MUST use WSS. Raw credentials MUST only be issued in unicast responses and sent on the explicit resume request. The server MUST persist only a digest, compare digests in constant time, and not expose credentials or digests in public responses, broadcast, URLs, logs, or telemetry. The browser MUST isolate storage per room and MUST NOT serialize resume credentials to general room storage, snapshots or share links.

#### Scenario: Another client observes room updates

- **WHEN** a guest is admitted or resumes while another client is subscribed
- **THEN** the observer receives public state only and cannot use it as resume proof
