---
title: Guest room reconnect without accounts
description: Restore verified guest seats independently of WebSocket connection IDs.
status: completed
priority: P1
created: 2026-12-07
branch: feat/guest-room-reconnect
---

# Guest Room Reconnect

## Outcome

A guest on the same browser profile keeps their seat, room access and current role across socket changes, including in locked and password-protected rooms. The creator remains primary host while the original room exists, even if offline. A TV-created room grants co-host to the first eligible remote once, without transferring ownership. Knowing a participant ID, room code, or password does not prove that the caller held an existing seat.

## Constraints

- Accountless; standard CSPRNG and fixed-size digest comparison; WSS in production. No client-controlled identity can authorize a resume or host action.
- Test-first implementation and OpenSpec scenarios. Keep policy, private storage, and protocol adapters separate. Preserve web/remote/TV behavior and existing headless HTTP agent auth except for the explicitly specified room-security changes.
- Guaranteed for the same browser profile while the room, seat, and credential are valid, on one realtime API instance. No guarantee if storage is cleared, the only issued token is lost, or the room expires.

## Non-goals

- Login, cross-device recovery, fingerprinting, persistent user profiles, XSS protection, permanent bans, changing room-code length, or rewriting playback/agent protocols.
- A room-switch feature or cross-room transaction. Room credentials do not identify independent clients across rooms.
- Multi-instance WebSocket presence, coordinated deployment, production data migration, or backfilling credentials from old IDs.

## Acceptance criteria

- A real reconnect uses a different socket ID and the same server participant ID/role. Locked/protected rooms resume without the original password. The owner resumes after ordinary guest expiry without any host reassignment; multi-tab, explicit co-host, and room closure behavior follow the [OpenSpec](../../openspec/changes/guest-room-reconnect/specs/guest-room-reconnect/spec.md).
- A different-room join or invite while bound does not leave the current room. Confirmed ordinary leave invalidates the seat and clears the matching saved credential; if the next join fails, the client stays in the lobby.
- Explicit leave by the last connected non-TV human host hands off control to the earliest eligible connected human remote, without transferring ownership. A TV host is the fallback; socket loss alone never promotes anyone.
- Resume denial, revocation, concurrent cleanup, TV classification, and privacy cases in the phases pass. Concurrent eligible TV-remote joins grant co-host exactly once; demotion, departure and reconnect do not reopen the grant. Either active host can close the room, including the first remote when the TV is offline. Denied resume never silently creates a new seat.
- Phase 1: `bun run test --project @vkara/api --project @vkara/validators --project @vkara/room`.
- Phase 2: `bun run test --project @vkara/web`.
- Phase 3, final proof: `bun run test:guest-room-reconnect:ci`. This command is added by Phase 3; it runs OpenSpec strict validation, live WebSocket/Redis integration, scoped coverage, and the existing full CI checks, without running the same unit suite twice. Scoped coverage MUST reach 100% lines, statements, functions and branches for the dedicated reconnect logic, with explicit regression/contract tests at the modified legacy integration points. This is not a claim of 100% across unrelated legacy code.

## Phases

1. [Server authority and protocol](phase-01-server-authority.md)
2. [Web, remote and TV reconnect](phase-02-client-reconnect.md)
3. [Integration, coverage and CI](phase-03-verification.md)

## References

- [Repository research and threat review](research/current-room-auth.md)
- [Decisions and rollout](../../openspec/changes/guest-room-reconnect/design.md)
- [OpenSpec task index](../../openspec/changes/guest-room-reconnect/tasks.md)
