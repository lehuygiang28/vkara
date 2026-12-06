## ADDED Requirements

### Requirement: Guest membership is independent of the socket

The server MUST assign a room-local public participant ID and issue a private, cryptographically random 256-bit resume credential after admission. A verified resume MUST reattach to the same participant and use its current server-side role without granting any new privilege. An existing seat MUST NOT be recovered from a public ID or room password alone. A valid existing seat MAY resume through the room lock without repeating the original password or agent join credential.

#### Scenario: Reconnect to a locked password-protected room

- **WHEN** an admitted guest reconnects with a different socket and presents valid proof for that room
- **THEN** the server attaches the new socket to the same seat and role with no duplicate participant or password prompt

#### Scenario: An unverified reconnect claims a known participant ID

- **WHEN** a connection supplies a public participant ID without valid private proof
- **THEN** no existing seat is attached, no binding changes, and lock and privilege checks are not bypassed

### Requirement: Room ownership does not change automatically

The creator MUST remain the primary host for the lifetime of the room instance, including while offline. Disconnect, reconnect, fresh join, and cleanup MUST NOT replace or demote the primary host. New co-hosts MUST be appointed explicitly except for the one-time TV bootstrap and explicit-leave handoff below. Co-hosts MUST NOT kick or demote the owner. Any currently attached host or co-host MUST be allowed to close or unlock the room; a member or an outdated binding MUST NOT authorize either action. Normal empty-room expiry still applies.

#### Scenario: Owner returns after being offline

- **WHEN** the owner returns with valid proof while the original room still exists, even after the ordinary guest expiry window
- **THEN** the same primary host seat is restored and no other participant is promoted or demoted

#### Scenario: A sibling tab remains connected

- **WHEN** one of two sockets attached to the primary host seat disconnects
- **THEN** only that socket is detached and the primary is unchanged

#### Scenario: A guest joins while the owner is offline

- **WHEN** a guest joins while the owner is offline and does not qualify for the one-time TV bootstrap
- **THEN** the guest remains a member unless explicitly appointed and an existing co-host stays a co-host

### Requirement: Explicit leave hands off the last non-TV controller

When a non-TV human host explicitly leaves and no other connected non-TV human host remains, the server MUST promote the earliest-joined connected non-TV, non-agent member to co-host in the same committed operation as the departure. Ties MUST be resolved by stable participant ID. A connected TV host does not prevent this handoff and retains its existing authority as a fallback. If no eligible member remains, the server MUST NOT promote anyone. Transport loss, kick, demotion, and cleanup MUST NOT trigger this handoff. The operation MUST NOT change ownership or reopen TV bootstrap.

#### Scenario: Last remote co-host leaves a TV room

- **WHEN** the only remote co-host explicitly leaves and the room has an attached TV owner and eligible members
- **THEN** the earliest eligible connected member becomes co-host and the TV remains primary host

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

### Requirement: Resume authority expires and can be revoked

Ordinary guest resume MUST fail at the offline expiry (five minutes if unlocked or 24 hours if locked at last disconnect), after explicit leave, or after kick. Owner leave MUST detach the owner's connections from that room but MUST NOT revoke the owner seat or its credential. Both kinds of credential MUST stop working at room closure or expiry, and MUST NOT authorize access to a new room using the same code. A failed attempt MUST leave memberships unchanged. Concurrent resume, eviction, and cleanup MUST NOT revive a revoked seat or detach a different live socket.

#### Scenario: Old credential after leave, kick, expiry, or code reuse

- **WHEN** the former participant presents an otherwise well-formed but invalidated credential
- **THEN** the API rejects restoration without exposing why or creating a new participant

### Requirement: Joining another room requires a separate leave

A bound socket MUST NOT create, join, or resume another room before leaving its current room. The server MUST reject such an attempt without leaving the current room or consuming a destination invite. The client MUST wait for confirmed leave before starting a new admission. On confirmed ordinary guest leave, the server MUST revoke the seat credential and its attached sockets, and the client MUST delete the matching saved credential.

#### Scenario: The next join fails after leave

- **WHEN** the user successfully leaves room A and their subsequent join to room B is denied
- **THEN** the client remains in the lobby and MUST NOT automatically reattach to A

### Requirement: Resume credentials are private

The production transport MUST use WSS. Raw credentials MUST only be issued in unicast responses and sent on the explicit resume request. The server MUST persist only a digest, compare digests in constant time, and not expose credentials or digests in public responses, broadcast, URLs, logs, or telemetry. The browser MUST isolate storage per room and MUST NOT serialize resume credentials to general room storage, snapshots or share links.

#### Scenario: Another client observes room updates

- **WHEN** a guest is admitted or resumes while another client is subscribed
- **THEN** the observer receives public state only and cannot use it as resume proof
