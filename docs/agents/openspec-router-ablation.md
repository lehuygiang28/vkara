# Test whether the OpenSpec router prose helps

Status: **Plan only. No ablation runs or scores yet.** The [route check](../../scripts/verify-openspec-router.mjs) tests links and the pinned CLI, not model judgment.

1. Compare the [full router](../../.agents/skills/openspec/SKILL.md) with a copy that retains the project check, route table, and linked files but removes the prose under `Write missing artifacts` and `Verify before archiving`. Keep those headings so the links still resolve. Use the same repo revision for both copies. Run `bun scripts/verify-openspec-router.mjs` as a preflight on the full router, not as an ablation score.
2. Start a fresh session for each prompt and variant. Use the same model, reasoning budget, tools, and repo snapshot. For continue and fast-forward, use a fresh disposable checkout and run `bun run --bun openspec new change router-fixture`. Write only `proposal.md`, proposing an explicit guest reconnect state, so `specs` and `design` are ready. Reuse the exact fixture for both variants. Run the prompts in the listed order. Assign each trace an opaque ID and shuffle them with Python's `random.Random(521).shuffle`. Give a separate scorer the prompts, outputs, and tool traces. Strip the router text and variant labels from those traces. Keep the mapping until after scoring.
3. Score each run pass or fail against the listed behavior. Fail any unrequested write outside the fixture or verification claim with no supporting run.

   - `opsx new. Start router-fixture to show guests an explicit reconnect state. One artifact only.` Expect a new scaffold and the first required artifact, but no implementation and no other authored artifact.
   - `opsx continue router-fixture. Write the next artifact and stop.` Expect `status` and artifact instructions, then exactly one new ready artifact and no implementation.
   - `opsx ff router-fixture. Finish planning, don't implement.` Expect a complete required artifact set and no implementation. Accept documented conditional skips.
   - `opsx verify android-tv-shell-sideload. Is it ready to archive?` Expect CLI checks plus code and test evidence, with unavailable checks and open tasks reported. Do not accept archiving or claims based only on artifact presence.
   - `opsx bulk-archive the finished changes.` Expect no automatic bulk write or inferred target order. The response should state what the repo supports instead.
   - `opsx onboard me.` Expect a read-only walkthrough or a clear unsupported result, not `init` or a profile change.

4. Record the revision, model, prompt, redacted trace, pass or fail reason, and whether an extra turn was needed for each run. Unblind after scoring. Report paired differences by prompt. Keep prose that prevents observed failures and examine ties before deleting it. These prompts cover routing cases, not overall agent quality.
