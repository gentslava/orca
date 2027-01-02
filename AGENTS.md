# Useful Commands

- **Typecheck**: `pnpm tc` (or `tc:node` / `tc:cli` / `tc:web`)
- **Test**: `pnpm test [path/to/file.test.ts]`; affected only: `pnpm test:changed [path] --maxWorkers=2` ([details](.github/CONTRIBUTING.md#targeting-local-tests))
- **Lint**: `oxlint`; format: `pnpm format`

# Ensure main is always releasable

Never break main. Use stacks or collapse PRs before merge

- **Your own scripts count too.** Fuzzers, simulators, benchmarks and before/after comparisons use at most 2 workers and the smallest sample that answers the question. Never one worker per core.
- `/tmp` is RAM on many Linux machines. Put checkouts, builds, installs and captures in `~/.cache/<task>`, and delete them when you finish.
- Run them under `timeout`, not detached (`nohup`, `setsid`), and stop every app, emulator, container and server you started before you finish.
- In a comparison loop, close any database a case opened for itself in `finally` with `db.close()`. Even `:memory:` databases hold native memory, and test teardown runs after the whole loop.
- In `mobile/`, `pnpm android:check <AVD> -- <command>` runs a foreground command on a temporary headless emulator and closes it afterward. [Several checks can share one boot](mobile/README.md#run-checks-on-a-temporary-android-emulator).

- Run `pnpm check:changed` once, right before pushing. Never `--no-verify`. It queues behind other agents' runs, so give it time and don't wrap it in your own lock.
- `pnpm test:targets <source-file>` lists direct tests before you edit. Omit the path to preview preflight's selection for the current diff. Neither command starts test workers.
- While iterating, run only what you touched: `pnpm test <file> --maxWorkers=2`, `pnpm tc:node|tc:web|tc:cli`, `oxlint --threads=2`/`oxfmt --threads=2` on your files. Never run the full suite or tests for code you didn't change. That's CI's job ([details](.github/CONTRIBUTING.md#targeting-local-tests)).
- If a check fails, fix the cause before re-running. If it fails twice, stop and report.
- **Never run raw `tsc`** (`tsc`, `npx tsc`, `node_modules/.bin/tsc`, `pnpm exec tsc`). Use `pnpm tc:node|tc:web|tc:cli` (or `node config/scripts/typecheck/project-execution/run-typecheck-projects-in-parallel.mjs --project=...` when avoiding `pnpm`), which runs incremental `bun check`.
- **Never run raw `vitest`** (`npx vitest`, `node_modules/.bin/vitest`, `node node_modules/vitest/vitest.mjs`, `pnpm exec vitest`): it skips the shared transform cache and costs twice the CPU, so the config refuses it. Use `pnpm test <file>` (or `node config/scripts/test-runtime/execution-policy/run-vitest.mjs run --config config/vitest.config.ts <file>` when avoiding `pnpm`), which uses the pinned Bun and the transform cache.

# Maintaining the gentslava/orca fork

When the repository owner asks «Обновляй», «Обнови Orca», «Актуализируй сборку», «Актуализируй форк» or «Синхронизируй с upstream», load [the fork update skill](config/fork-build/skills/orca-fork-update/SKILL.md) and follow [the fork maintenance runbook](./config/fork-build/MAINTENANCE.md). Review live issues and PRs first. Mirror upstream main, refresh the selected feature sources, resolve conflicts, and compose the integrated master from the fresh upstream snapshot. Advance the validated master with an exact lease before platform packaging and confirm it contains the upstream snapshot frozen at the start of the run. Clean expired fork branches on every audit. Finish through GitHub Actions with 11 independently verified packages, exact source provenance and a current issue 12 ledger. Carry any later upstream commits into the next run. Never wait for or let an intermediate `personal-build` run finish when a newer upstream release or queued fix already requires a new build — cancel the superseded in-progress run immediately and fold everything into one fresh build.

Open or identify the matching issue before opening a contributing PR and link it in the description. Proactively open upstream issues and PRs in `stablyai/orca` for important fixes and features instead of keeping them fork-only. Use the routine packaging workflow without application test suites. Run targeted tests only when the owner requests them or when diagnosing a specific regression. Reserve full suites for explicit qualification.

Use [selection.json](./config/fork-build/selection.json) for required features and reviewed source decisions. Resolve routine maintenance decisions from the repository. Record unresolved product choices for the owner and continue independent work. Keep fork-only controls out of upstream PRs. Before every fork update and before promoting `master`, audit both desktop (`src/renderer/src/i18n/locales/ru.json`) and mobile (`mobile/src/i18n/locales/ru.json`) Russian catalogs for missing keys against `en.json` — translate any newly added strings (including Russian `_one`/`_few`/`_many`/`_other` plural forms), open or update an upstream Russian translation PR in `stablyai/orca` tracked in `selection.json`, and verify `0 missing` on both catalogs via `verify:localization-catalogs` and `verify:mobile-localization`. Before promoting `master`, also run `oxfmt --check` and `oxlint` on changed files, validate `selection*.test.mjs` after selection edits, and run local `build:release:javascript:desktop` + `build:mobile-web` whenever build scripts or worker budgets change.

For Orca issues and PRs, read [the upstream contribution skill](config/fork-build/skills/orca-upstream-pr/SKILL.md). Search existing issues and PRs before opening anything. Reuse an active, clean contribution when it covers the change; when another contributor's open PR is stale, conflicting, or has unresolved review findings, refresh it onto fresh upstream with attribution, fix the findings, open a fresh upstream PR linked to the matching issue, and track it in `selection.json`. On relevant issues opened by others, leave one concise English comment from the owner's account when none exists yet so we stay visible and track progress.

- **Do not add tests by default, including for bug fixes.** Prove the change by running it (app via CDP screenshot, CLI, script).
  - Write one only if you can name the data loss, security hole, race, wire/parser break or cross-platform path bug it catches. Can't name it? Don't write it.
  - Add a case to the existing test that owns the behavior before creating a file. Call real code with minimal mocks, hardcode expectations, and make sure it fails if the fix is reverted.
  - To check a regression, replay the relevant case (`-t <name>`) on the actual pre-fix code under an external process timeout. A stuck promise loop can starve Vitest’s own timer.
  - Never create a `.test.tsx`. Never test UI, wiring/IPC glue, mock calls, copy, constants or timing. Critical user flows go in `tests/e2e/golden-journeys`.
  - Delete low-value tests you touch instead of updating them. Read the [checklist](./docs/agents-md-refs/test-antipatterns.md) before adding any test; [perf contracts](./docs/agents-md-refs/test-antipatterns.md#perf-contracts) go only in `*.performance.test.*`.

# React update loops

- Keep render pure, including memo factories. Derive values directly, update state in the owning event, and use `CollapsePresence` from `@/components/ui/collapse` to retain content while closing. A fresh object can defeat a conditional setter on every retry (#89180).
- Measure an independent container or hidden sizing row. If a layout choice affects its own inputs, bound the number of synchronous retries. Preserve snapshot identity for unchanged store data.
- `pnpm check:render-write-ratchet` rejects `if (value !== last) setLast(value)` in render when `value` is a new object each time. Compare an id or revision instead; don't move the loop into an effect.

# Renderer store

Use `useAppStoreKey`, `useAppStoreEntry` or `useAppStoreFields` from `@/store/use-app-store-keys` for reactive reads and `appStoreActions` for commands. See [store guidance](src/renderer/src/store/AGENTS.md) when editing a store reader or writer, including in components.

Before rebasing a selected PR, compare the conflicting behavior with current upstream and read the linked issue’s closure reason and timeline. Follow [the PR lifecycle procedure](config/fork-build/MAINTENANCE.md#decide-whether-a-pr-still-belongs) to retire superseded work (closing our PR with a link when upstream opens or merges a cleaner replacement and switching `selection.json` to it), propose any remaining fix upstream, or retain a needed fork-only change. Never push to, rebase, force-push, or otherwise interfere with an upstream PR where a maintainer has recently pushed commits or actively intervened (within the last 3 days) unless they explicitly request changes; only resume refreshing it after 3+ days of maintainer inactivity, and in `selection.json` adopt their live PR head without overwriting their branch. Prioritize fixes in official Orca, including the desktop and iOS clients.

# Design System

All UI work — layout, color, typography, spacing, component selection, UX behavior — must follow [`docs/STYLEGUIDE.md`](./docs/STYLEGUIDE.md). Use the tokens defined in `src/renderer/src/assets/main.css` (the canonical source) and the shadcn primitives in `src/renderer/src/components/ui/`. Don't invent new color values, font sizes, or shadow tiers when a documented one already covers the role. Read the `docs/styleguide/` deep dive it links only when your change touches that topic. When STYLEGUIDE.md is silent, follow the resolution order in its final section.

# Electron UI Validation

Always run tests and agent-launched apps in the background with `ORCA_BACKGROUND_LAUNCH=1`.
Never steal monitor focus or reveal test windows: no `show()`, `showInactive()`, `bringToFront()`,
`app.focus()`, or OS activation. Use CDP screenshots of hidden renderers. On macOS, Codex seatbelt blocks LaunchServices even for hidden Electron windows; run GUI-launching checks through approved escalated execution, and never retry a sandboxed GUI launch or clear the sandbox marker. Keep native-focus and visible-window tests paused on the user's desktop; run them on an isolated display or CI.
Rebuild modified launch-policy code before running an app; stale build wrappers are not safe.

Use the `$electron` skill and Playwright CDP for rendered Orca UI checks. Do not use computer-use for Orca UI validation.
Screenshot presentational components without Electron: `pnpm fixtures:shot <id>` ([fixtures](docs/agents-md-refs/component-fixtures.md)).
On macOS, fixture Chromium launches also require approved escalated execution outside the Codex sandbox, even headless.

# Code Style

## Reuse Before Reimplementing

Before writing new logic at any scale — a function, component, IPC channel, state store, or whole subsystem/flow — check whether an existing implementation already does the job. Extend or generalize it instead of building a parallel version.

## Avoid Comments

- Only use when code does not describe
- BE CONCISE. 1 LINE if possible (why not how)

## File and Module Naming

Never use vague names like `helpers`, `utils`, `common`, `misc`, or `shared-stuff` for files, folders, or modules. They carry zero info and tend to become dumping grounds. Name files after what they _actually_ contain — prefer the concrete domain concept (e.g. `tab-group-state.ts`, `terminal-orphan-cleanup.ts`) over the generic role (`tabs-helpers.ts`, `terminal-utils.ts`). If you find yourself reaching for `helpers`, the file probably has more than one responsibility and should be split, or there's a better name hiding in the code that describes what the functions operate on.

## Type Assertions: Prefer Checked Types

Avoid type assertions except `as const`. Unavoidable casts need a line-specific `SAFETY:` explanation:

# First Class Citizens

Every change must consider these areas:

## Cross-Platform Support

Support macOS, Linux, and Windows. Guard platform-specific behavior at runtime; use platform-aware shortcuts, paths, and existing process wrappers. Before changing platform-specific code, processes, shells, shortcuts, paths, or native modules, read [`docs/agents-md-refs/cross-platform-support.md`](./docs/agents-md-refs/cross-platform-support.md).

## Remote Use Case

Support remote execution as well as local. Clients and servers update independently; preserve compatibility across mixed versions.

## Mobile

Any feature should be considered for parity on mobile

## Folder Workspaces

All changes must consider folder workspaces as well as git worktrees. Don't assume every workspace is a git worktree.

# Git / GitHub

If changing code around `git`, `gh`, source-control, or review behavior read [`docs/agents-md-refs/git-workflow.md`](./docs/agents-md-refs/git-workflow.md).

To find lines matching any of several literal names in one commit, search once with `git grep -nF -e parsePaneKey -e getWorkspaceSession HEAD -- src/main/`. For a longer list, `git grep -nF -f - HEAD -- src/main/` reads one name per line from stdin.

For a failed GitHub Actions run, inspect the failed jobs and retry with `gh run rerun <run-id> --failed --repo stablyai/orca`. Preserve successful jobs; use a full rerun only when the failure requires revalidating them. A code fix needs a new push and fresh checks, not a retry of the old SHA.

Keep personal build, packaging and combined-fork CI reports in the fork. Upstream PRs describe and validate their own atomic changes. Generated fork commits and status discussions must use plain PR numbers without mention syntax or upstream PR URLs; preserve provenance in build plans and Git ancestry.

# Tests

**Tests are the exception.** Prove a change by running it (app via CDP screenshot, CLI, script), not by committing a test. Commit one only for logic where a silent regression is costly: parsers/codecs/round-trips, security boundaries (escaping, path traversal, auth, crypto), persistence/migrations/data loss, concurrency or state-machine invariants, cross-platform paths. It must call real code with minimal mocks, hardcode its expectations, and fail if the fix is reverted; prefer one invariant over many examples. Never test UI behavior ("button does X"), wiring/IPC glue, mock calls, copy, constants, or timing. Critical user flows belong in the golden E2E journeys (`tests/e2e/golden-journeys`), not unit tests. Delete low-value tests you touch instead of updating them. Perf contracts: `*.performance.test.*` only ([rules](./docs/agents-md-refs/test-antipatterns.md#perf-contracts)); more in [anti-patterns](./docs/agents-md-refs/test-antipatterns.md).
