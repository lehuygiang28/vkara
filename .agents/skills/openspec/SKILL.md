---
name: openspec
description: The starting point for anything OpenSpec. Use when the user asks for OpenSpec work without naming a skill, is unsure how to do something in OpenSpec, asks where a change stands or what to do next, or asks for several OpenSpec steps at once. Also use when the user says "openspec" and no more specific OpenSpec skill fits.
allowed-tools: Bash(openspec:*) Bash(bun run --bun openspec:*)
license: MIT
compatibility: Requires openspec CLI.
metadata:
  author: openspec
  version: "1.0"
  references: "e3c17f7c3bc4"
---

OpenSpec helps people and coding agents agree on what software should do, and keeps that agreement true as the code changes. Each change is planned as an update to the specs, reviewed before code is written, and merged into them once it is built.

You are the starting point for anything OpenSpec in this project. Work out what the user needs, then do one of three things: answer their question, hand the request to the skill that does it, or run several skills in order.

**How OpenSpec fits together**

- `openspec/specs/` says how the system behaves today.
- `openspec/changes/<name>/` holds one planned change: its proposal, spec updates, design and tasks.
- A change usually goes: explore (optional), propose, apply, verify (optional), archive. Archiving updates the specs and moves the change to `openspec/changes/archive/`.

**Project check:** [General help, setup, and troubleshooting](references/answers.md) do not require a project root. For project-specific requests, run `bun run --bun openspec list --json` from the repo. Read the JSON even if the command exits non-zero. For a selected store, append `--store <id>` to root-aware commands. Keep the same store through the workflow.

If an OpenSpec JSON error has `recovery: agent`, follow its `fix`, tell the user what you did, and retry the failed command. If recovery fails or requires permissions you don't have, stop and report the error. If `recovery: user`, stop and show the user the error and its fix.

If `root` is an object, continue. If `"root": null`, check the status before assuming the project is uninitialized. Commands such as `openspec new change` can create a root as a side effect.

If `"root": null` and a `status` error message starts with `Declared in` or `Invalid store declaration in` and names this project's `openspec/config.yaml` (or `config.yml`), the project uses OpenSpec but its declared store cannot be resolved. Stop and show the user that error's `message` and `fix`. Do not follow the branches below.

Otherwise, with no root, what happens next depends on how this workflow was reached:

- **Auto-selected**: you chose this workflow yourself, without the user naming OpenSpec, naming this skill, or invoking this skill by name. Stop using OpenSpec and answer the request normally, as you would with no OpenSpec installed. Do not ask them to set anything up and do not mention OpenSpec setup.
- **Explicit OpenSpec request**: the user named OpenSpec, named this skill, or invoked this skill by name. Stop and ask how to proceed: set this project up (`openspec init`), target a store they already have (`--store <id>`), or continue without OpenSpec for this request. Wait for their answer.

In both branches, never create the root as a side effect: do not run `openspec init` until the user asks for it, do not hand-create `openspec/` files, and do not let a command create it.

**When the user is unsure**

If they ask where things stand or what to do next, read [how to check change status](references/where-things-stand.md).

If they ask how OpenSpec works or how to set something up, read the [OpenSpec reference](references/answers.md).

**Pick a route**

Use the CLI pinned in `package.json`. Run `openspec` examples in this router, its references, and linked skills as `bun run --bun openspec` from the repo. These routes do not require a different profile.

Treat requests for `openspec-new-change`, `openspec-continue-change`, `openspec-ff-change`, `openspec-verify-change`, `openspec-bulk-archive-change`, and `openspec-onboard` as requests for the corresponding `opsx` route below. Those names are not installed skills in vkara.

| The user wants to | Use |
|---|---|
| Think through an idea before deciding what to build | [Explore](../openspec-explore/SKILL.md). |
| Propose a new change with all required artifacts (`opsx propose`, `opsx ff` for a new change) | [Propose](../openspec-propose/SKILL.md). Stop before implementation. |
| Start a change one artifact at a time (`opsx new`) | Follow [Propose](../openspec-propose/SKILL.md) through context, lifecycle, and `openspec new change "<name>"`. Write only the first ready artifact using the [artifact steps](#write-missing-artifacts). |
| Write the next artifact (`opsx continue`) or all remaining artifacts (`opsx ff` for an existing change) | Follow the [artifact steps](#write-missing-artifacts). Stop after one artifact for continue. |
| Revise the plan of an existing change | [Update change](../openspec-update-change/SKILL.md). `openspec update` refreshes generated files instead. |
| Implement the tasks of a change | [Apply](../openspec-apply-change/SKILL.md). |
| Check the code against a change before archiving (`opsx verify`) | Follow the [verification steps](#verify-before-archiving). |
| Update the main specs and keep the change open | [Sync specs](../openspec-sync-specs/SKILL.md). |
| Finish a change and archive it | [Archive](../openspec-archive-change/SKILL.md). |
| Archive several finished changes (`opsx bulk-archive`) | No bulk workflow ships here. For changes the user explicitly selected and ordered, follow the Archive skill one at a time and stop on a blocker. Do not infer an order for overlapping spec updates. |
| Take a guided first run (`opsx onboard`) | No guided onboarding workflow ships here. Offer the [OpenSpec reference](references/answers.md) and a read-only walkthrough using `openspec list --json` and `openspec status --all --json`. |

Ask which route to take only when different interpretations would change what you write or how far you proceed. If a linked skill is missing, report the missing file. Do not regenerate skills to fix routing.

### Write missing artifacts

Use the artifact rules in [Propose](../openspec-propose/SKILL.md). Run `openspec status --change "<name>" --json`. Follow the dependencies of `applyRequires` to find the required artifacts, including missing dependencies of artifacts marked `done`. Write the named artifact if it is missing and ready. If the user did not name one, pick the next missing required artifact whose dependencies are satisfied. Run `openspec instructions "<artifact-id>" --change "<name>" --json` and read the dependency files. Use the reported output path and the Propose skill's path checks before writing. Respect skipped and conditional artifacts. Refresh status after each artifact. Report unresolved dependencies rather than editing existing artifacts or implementing tasks.

### Verify before archiving

Run `openspec status --change "<name>" --json` and `openspec validate "<name>" --type change --strict --json`. These check artifact state and spec structure, not the implementation. Read the requirements, scenarios, and task list. Match each behavior to code and a test or a reproducible check, then run the relevant checks. Report gaps, failures, and untested scenarios with their evidence. Do not modify files, mark tasks done, or archive as part of verification.

**Several steps at once**

For requests with several steps, such as "implement this change, then archive it", run the requested routes in order. Finish each route before starting the next. Respect each route's authorization and stop conditions. Report a known blocker before starting the sequence.
