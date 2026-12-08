# Container and standalone test audit

## Retained Vitest cases

Each case in `containers/tests/runtime-floor.test.ts` catches a different way to ship or recommend an unpatched runtime.

| Case | Bug it catches |
| --- | --- |
| Accepts only full releases at or above the October 2026 patches | A floating, prerelease, or below-floor tag passes validation, or a patched distro-specific tag is rejected. |
| Reads runtime images that follow FROM flags | A platform flag hides an old Bun or Node base image from inspection. |
| Reports a below-floor pin from a fixture tree | The repository scan silently misses an outdated API Dockerfile even though the version validator works. |
| Requires every setup-bun step and a full setup-node release | A pinned first CI step masks an unpinned second step, or a major-only Node pin passes. |
| Pins container, package manager, CI, and documented releases | A real repository edit reintroduces an outdated runtime while the scanner's fixtures stay green. |

## Deleted cases

The valid fixture tree duplicated the clean repository scan and the explicit version-boundary checks. Four web environment cases matched source text without loading a client bundle. The compiled Playwright case matched Dockerfile paths without resolving Playwright from the final API image. Removing them drops checks for those spellings; neither the old assertions nor the retained runtime-floor tests establish that the built images work.

## Standalone checks

- `scripts/prove-container-runtimes.mjs` checks whether the pinned registry images advertise the expected runtime versions. `time bun scripts/prove-container-runtimes.mjs` passed before (10.328 s) and after (10.232 s). Both runs used registry metadata because no container runtime was available. One timed sample per revision includes network latency and does not demonstrate a speedup.
- `scripts/sentry/check-error-recovery.mjs` checks two browser failures: a transient error that never recovers in place, and a persistent error that never redirects home. Not timed; no development server was listening on `localhost:3000`.
- `containers/api-redis/scripts/check-proxy-local.sh` is a manual connectivity diagnostic. Its outbound IP and TikTok response headers help distinguish a broken tunnel from destination-specific reachability problems. It does not assert the expected IP or HTTP status. Not timed; the required tunnel configuration was unavailable.
