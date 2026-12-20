# Test organization

- Put Vitest specs (`*.test.ts`) under the owning workspace's `tests/` directory. Put cross-project container, build, and config checks under `containers/tests/`. The Vitest suite checks spec placement so misplaced files do not silently go undiscovered.
- Put reusable test code in `tests/helpers/` and test data or factories in `tests/fixtures/`. Import shared fixtures from tests via relative paths. Keep them out of production imports and package exports. Repository coverage excludes `tests/` directories.
- Keep manual diagnostics under the owning `scripts/` directory with action names such as `check-*`. The automated suite can test a diagnostic with mocks without running it against live services.

Run `bun run test` for the Vitest suite. Run `bun run coverage:repo` to check the repository-wide minimum of 95% for statements, branches, functions, and lines.

## Room browser checks

- **Playback command order:** Run `bun run verify:room -- playback-order`. A phone remote replays a song, seeks forward, and receives the delayed replay before the seek confirmation. The playback scrubber must stay at the new position.
- **Guest reconnect and leave:** Run `bun run test:e2e -- mobile-room-rejoin.spec.ts` with development Redis running. Guests recover the same participant after reload or tab discard. Explicit leave keeps the user in the lobby.
- **TV-first room host:** Run `bun run test:e2e -- tv-first-phone-host.spec.ts` with development Redis running. The first phone to join an automatically or manually created TV room becomes the host.

To run `verify:room`, install the workspace dependencies and Playwright Chromium (`bun run --cwd apps/web playwright install chromium`). Start Docker. The command starts its own Redis container, API, and Next dev server. It does not use the checkout's `.env` files or the default Redis port. It removes the services and the disposable Next workspace when the run ends.

The command prints the evidence directory. Open `trace.zip` with `bun run --cwd apps/web playwright show-trace <path-to-trace.zip>`. The same result directory contains `scrubber-after-replay.png` and `timeline.json`. The timeline records only playback command order, the visible volume marker, and scrubber values. It omits raw WebSocket messages and room identifiers. The Playwright trace includes the synthetic room session.

## Manual diagnostics

- **Sentry recovery:** Start `bun run dev:web` on `localhost:3000` and make sure Playwright Chromium is installed. Run `node scripts/sentry/check-error-recovery.mjs` to exercise the development-only recovery page in a real browser. The script checks in-place recovery and redirect-to-home behavior.
- **Proxy connectivity:** Run `containers/api-redis/scripts/check-proxy-local.sh` with the tunnel host and proxy credentials set as shown in the script. Inspect the outbound IP and TikTok response headers. The script does not assert either value.
