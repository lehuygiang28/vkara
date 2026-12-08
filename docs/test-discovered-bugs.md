# Bugs found while writing tests

Record each finding here when a test, fixture, or manual check first exposes it. Include reproduction steps, expected and actual results, status, and a link to the regression test when one exists. Keep product bugs separate from test infrastructure problems. Mark a bug fixed only after the regression fails before the fix and passes after it.

See [test organization](testing.md) for where to place regression tests and how to run the suite.

## Product bugs

- **TEST-001: Late pagination overwrites a newer search. Fixed.** Start loading another page, submit a new query, then resolve the old request. Its results could append to the new search and overwrite its cursor. A late TikTok session-expired error could also clear the new session and stop its loading indicator. Pagination now ignores results, errors, and cleanup from a superseded search. [Regression tests](../apps/web/tests/store/state-search.test.ts).
- **TEST-002: The End key moves the scrubber without seeking. Fixed.** Focus the playback slider and press `End`. The thumb moved to the song duration but sent no seek command. The scrubber now handles the keyboard commit callback arriving before the change callback. The regression test requires exactly one seek to the duration. [Scrubber test](../apps/web/tests/hooks/youtube-player-actions.integration.test.ts).
- **TEST-003: Duplicate video IDs produce duplicate browse rows. Fixed.** Return `first, second, first` in one browse response. The feed returned all three items, producing duplicate React keys where rows are keyed by video ID. The ranker now keeps the first occurrence of each ID before ranking. [Browse feed test](../apps/web/tests/hooks/search-edge-browse-feed.test.ts).
- **TEST-006: QR scanner dialog has no accessible description. Open.** Opening the scanner in the settings integration tests produces a dialog-library warning about a missing description. Confirm what instructions should be announced before choosing a fix. [Scanner tests](../apps/web/tests/components/settings-scanner.test.ts).
- **TEST-007: TikTok resumes the wrong search when queries share a prefix. Fixed.** Search for `music`, let another device search for `musical`, then resume the first search. The pool could scroll the second search page and return only cached results. It now checks for the exact query. [Browser pool tests](../packages/tiktok/tests/browser-pool.test.ts).
- **TEST-008: An invalid TikTok cursor wins over a valid page response. Fixed.** Receive `cursor=bad` before an eligible continuation response. Parsing the invalid cursor produced `NaN`, which bypassed the minimum-cursor check. Pagination now rejects non-finite cursors. [Pagination tests](../packages/tiktok/tests/scroll-pagination.test.ts).

## Test infrastructure

- **TEST-004: Nickname reset assertion depends on the test machine. Fixed in tests.** Clearing the nickname could return `Linux` instead of the test's expected label. The settings test now supplies a fixed device label and verifies that label is used. [Settings tests](../apps/web/tests/components/settings-room.test.ts).
- **TEST-005: OTP timers can outlive the test DOM. Mitigated in tests.** The OTP dependency schedules synchronization callbacks that can still run after unmount. The lobby tests now drain those callbacks under fake timers before tearing down the DOM. This does not change the dependency's behavior. [Lobby tests](../apps/web/tests/components/remote-entry-lobbies.test.ts).

## Developer tooling

- **TEST-009: Relative import restrictions miss deeper paths. Open.** ESLint accepts a web-to-API import that goes up five directories and a package-to-app import that goes up four. The restrictions are intended to enforce the layer boundary regardless of directory depth. [ESLint config tests](../containers/tests/config-contracts-eslint.test.ts).
- **TEST-010: The browser experiment flag rule misses arrow functions. Open.** ESLint rejects an `isExperimentsEnabledOnWeb` function declaration that reads `env.VKARA_EXPERIMENTS`, but accepts the same read in an arrow function with that name. [ESLint config tests](../containers/tests/config-contracts-eslint.test.ts).
- **TEST-011: Some safelisted opacity classes are not emitted. Needs triage.** Tailwind emits `opacity-45` but not `opacity-46` when compiling the configured safelist. Check whether any caller needs values outside the theme's opacity scale before changing the config. [Tailwind config tests](../containers/tests/config-contracts-tailwind.test.ts).
