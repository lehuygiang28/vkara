# Test organization

- Put Vitest specs (`*.test.ts`) under the owning workspace's `tests/` directory. Put cross-project container, build, and config checks under `containers/tests/`. The Vitest suite checks spec placement so misplaced files do not silently go undiscovered.
- Put reusable test code in `tests/helpers/` and test data or factories in `tests/fixtures/`. Import shared fixtures from tests via relative paths. Keep them out of production imports and package exports. Repository coverage excludes `tests/` directories.
- Keep manual diagnostics under the owning `scripts/` directory with action names such as `check-*`. The automated suite can test a diagnostic with mocks without running it against live services.

Run `bun run test` for the Vitest suite. Run `bun run coverage:repo` for repository-wide coverage, which targets 100% for statements, branches, functions, and lines.
