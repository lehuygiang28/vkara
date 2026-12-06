## 1. Server authority

- [x] 1.1 Write protocol, seat authority, public snapshot and durable ownership tests; implement server-created participant identity and verified credential issuance/resumption.
- [x] 1.2 Add atomic room membership, closure and revocation; remove disconnect succession, add explicit-leave handoff, and preserve one-time TV co-host bootstrap with permission to close; complete Phase 01 acceptance proof.

## 2. Browser reconnect

- [x] 2.1 Write reconnect and storage tests; implement private transport/storage, role UI and provider integration.
- [x] 2.2 Exercise cold/warm reconnect, TV behavior and credential cleanup; complete Phase 02 acceptance proof.

## 3. Release proof

- [x] 3.1 Add real Redis/WebSocket scenarios and scoped 100% coverage enforcement.
- [x] 3.2 Integrate the combined CI proof and run it successfully; see the [execution plan](../../../plans/20261207-0039-guest-room-reconnect/plan.md) for exact commands and ownership.
