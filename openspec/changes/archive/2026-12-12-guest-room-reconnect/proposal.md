## Why

A network interruption can replace the socket and cause a guest to lose the room or host role. A browser-supplied device ID is not proof that the guest previously held a seat.

## What Changes

- Restore an existing guest seat with a private, room-scoped credential, without accounts or device fingerprinting.
- Require a confirmed explicit leave before joining another room. A join or invite never implicitly leaves the current room.
- Keep the creator as primary host for the room lifetime. A TV-created room grants co-host to its first admitted human remote once. Active hosts can close the room. On explicit leave by the last connected non-TV host, promote the earliest eligible connected human remote. Never promote on a network drop; TV remains a fallback controller.
- **BREAKING:** A legacy device ID no longer restores a seat or grants access to a locked room. Automatic host succession on disconnect is removed, and TV-remote bootstrap cannot repeat. Clients must update; there is no unsafe device-ID migration.

## Capabilities

### New Capabilities

- `guest-room-reconnect`: Verified guest resumption, durable room ownership, revocation, and credential confidentiality.

### Modified Capabilities

- `url-command-security`: An invite to another room cannot implicitly leave the current room. HTTP agent room-control authentication and token semantics are unchanged.

## Impact

WebSocket room service and shared protocol, Redis room state, web/remote/TV reconnect and participant UI, cleanup worker, and scoped test/CI tooling.
