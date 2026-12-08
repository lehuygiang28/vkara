# Test organization

- Put Vitest specs (`*.test.ts`) under the owning workspace's `tests/` directory. Put cross-project container, build, and config checks under `containers/tests/`. The Vitest suite checks spec placement so misplaced files do not silently go undiscovered.
- Put reusable test code in `tests/helpers/` and test data or factories in `tests/fixtures/`. Import shared fixtures from tests via relative paths. Keep them out of production imports and package exports. Repository coverage excludes `tests/` directories.
- Keep manual diagnostics under the owning `scripts/` directory with action names such as `check-*`. The automated suite can test a diagnostic with mocks without running it against live services.

Run `bun run test` for the Vitest suite. Run `bun run coverage:repo` for repository-wide coverage, which targets 100% for statements, branches, functions, and lines.

## Manual diagnostics

- **Sentry recovery:** Start `bun run dev:web` on `localhost:3000` and make sure Playwright Chromium is installed. Run `node scripts/sentry/check-error-recovery.mjs` to exercise the development-only recovery page in a real browser. The script checks in-place recovery and redirect-to-home behavior.
- **Proxy connectivity:** Run `containers/api-redis/scripts/check-proxy-local.sh` with the tunnel host and proxy credentials set as shown in the script. Inspect the outbound IP and TikTok response headers. The script does not assert either value.
