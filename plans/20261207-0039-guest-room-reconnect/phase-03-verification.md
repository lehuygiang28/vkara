# Phase 03: Integration, Coverage and CI

Status: pending. Requires Phases 01 and 02.

## Tests Before

- Add a Bun integration harness with an ephemeral local port using the real Elysia WS plugin and isolated Redis. Exercise create, fresh join, locked/password reconnect on a new socket, owner return after ordinary guest expiry without host reassignment, existing co-host authority, owner leave, room expiry, revocations, same-code recreation, and concurrent resume/leave/close and stale cleanup. Assert public/private frame boundaries, generic invalid input handling at the WS layer, and no retry side effects. Use injected time/barriers and no production services or shared Redis data.
- Verify that a join to B is rejected while in A without consuming its invite; confirmed ordinary leave revokes A across tabs sharing that seat. Join B separately and verify stale A requests cannot affect B.
- Race two eligible remotes against a fresh TV room over real WebSockets. Verify exactly one receives co-host, the TV remains owner, and a later join is not elevated after the co-host is removed.
- Verify the first remote can close while the TV is offline and both credentials then fail. Control a demotion/close race and assert close is denied when demotion commits first.
- Race explicit leaves by two remote hosts: promote once if the last leaves and an eligible remote remains, keep the TV owner's authority, and reject duplicate handoff on replay. Contrast with a transport close, which never hands off.
- Configure the coverage gate to fail on untested feature code. Name the complete feature file list before filling holes: all new executable production modules for credentials, seat authority/revocation, ownership, WS reconnect handling and client resume storage. Include uncovered files and require per-file and aggregate 100% statements, branches, functions and lines. Do not add ignore directives or move behavior to unmeasured legacy glue. Cover modified legacy adapters with contract tests and review the inclusion list against the final diff.

## Refactor

- Add a lockfile-pinned Vitest v3 coverage provider matching the installed Vitest version. Wire `test:guest-room-reconnect:ci` to run strict OpenSpec validation, the real Redis/WS integration proof, the existing full Vitest run with scoped coverage enabled, then the rest of the existing CI checks (typecheck/lint/build) without duplicating the unit run. Wire CI to provide isolated Redis and a pinned OpenSpec CLI; document setup for reproducing the same single proof locally. The default CI must fail if the feature proof fails or required dependencies are missing, not silently skip it.
- Close uncovered cases with narrowly scoped tests; keep a scenario-to-test map in the change tasks or test descriptions. Verify the existing container runtime checks remain in CI and that the hosted TV flow requires no incompatible browser API.

## Tests After

- For a local run, start an isolated loopback Redis 7 instance, set `REDIS_HOST` and `REDIS_PORT` to that instance, and use the public build endpoints from `.github/workflows/ci.yml`. The harness opens the API on an ephemeral port and writes test rooms to that Redis instance. Do not point it at a shared or production Redis.
- Final proof: `bun run test:guest-room-reconnect:ci`. Record output showing covered module list and each metric, passing live WS/Redis scenarios, and unchanged repo checks. Do not claim coverage outside the configured scope or run another proof of the same behavior in the review step.
