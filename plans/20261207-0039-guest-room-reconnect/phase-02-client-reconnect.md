# Phase 02: Web, Remote and TV Reconnect

Status: pending. Requires Phase 01. Domain: frontend development.

## Tests Before

- Write failing WebSocket/provider tests for cold reload and transport reconnect, authenticated success before draining any queued room actions, no repeated password/token minting on resume, server-supplied `yourParticipantId` driving host controls, and stale replies from the prior socket not changing state.
- Add storage and reconnect cases: same browser profile uses an already stored seat across tabs; simultaneous first admissions without a credential are independent seats; rejected storage uses memory for the current page only; malformed/obsolete/expired entries are removed; password/joinToken still work for fresh join; `RESUME_DENIED` does not silently create or join a room.

## Refactor

- Own `websocketStore.ts`, `websocket-provider.tsx`, web lifecycle/persistence and room role consumers. Keep raw token handling in a narrow dedicated storage/transport module. Extract it from the incoming success payload before publishing a general store event; do not include it in the generic outgoing retry buffer. Use the same credential on retries within policy. Use `yourParticipantId` for room identity in UI; unrelated personalization may keep its existing local device identifier.
- Clear ordinary local credentials on confirmed leave or kick; keep owner credentials on leave, with no client-side guest expiry. Clear either on confirmed closure or definitive denial of that credential, not on network failure or rate limiting. Match the exact credential used so stale tabs cannot delete a newer entry. Gate join/create on confirmed leave; an invite must not implicitly leave. Fence late messages and queued actions by room instance and connection so they cannot affect the next room. A user returning to an owned room with stored proof must be able to select resume. Do not silently fall back to fresh join or TV recreation on denial. TV recovery requires a separately confirmed room-not-found path.
- Enforce secure production transport using the existing endpoint config; do not add required browser crypto or cookie support to TV shells. Document why a tab without access to the stored credential cannot restore that seat.

## Tests After

- Verify that URL parsing/share output, persisted room snapshots, message queues and generic transport observers do not contain the token. Cover invite to another room while bound, lost or late leave confirmation, lobby on failed join after leave, owner leave and later return, immediate controls including close for the server-verified first TV remote, loss of co-host privileges on explicit demotion, and TV recovery with and without proof.
- Phase proof: `bun run test --project @vkara/web`.
