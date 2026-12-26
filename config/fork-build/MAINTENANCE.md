# Maintaining the Orca fork

## Branches and authority

- `stablyai/orca:main` supplies the upstream application.
- `gentslava/orca:main` mirrors upstream main. It can be refreshed before the application is composed.
- `gentslava/orca:master` contains the verified composition plus fork control files. Pull requests for maintenance target this branch. Use an isolated checkout based on its live remote head.
- [selection.json](selection.json) defines which features the build requires. [Issue 12](https://github.com/gentslava/orca/issues/12) tracks selected PRs across closures and records the last verified, promoted release.
- [personal-build.yml](../../.github/workflows/personal-build.yml) is the scheduled and manual release entry point. The separate macOS preview workflow is for diagnostics and uploads its result to Actions.

## Start an update

Read [AGENTS.md](../../AGENTS.md) and the [fork update skill](skills/orca-fork-update/SKILL.md). Work from an isolated control checkout based on live fork master. Record the live upstream main, fork main and fork master SHAs and the last successful release from issue 12. Use Node 24 and the committed package manager for any diagnostics.

1. **Review issues and PRs first.** Inventory owner PRs and open issues. Compare states and heads with the last source plan and issue 12. Confirm that merged changes appear on upstream main. Review closed PRs for retained behavior and verify the actual behavior of replacements. Check issue links and review which issues still need work.
2. **Refresh the mirror.** Fetch live upstream main. Fast-forward `origin/main` to the same SHA, using the exact previous main lease and the rollback ledger in the same atomic push. Verify both remote refs.
3. **Refresh selected PRs on the new main.** Audit composition and resolve conflicts. Check every owned open PR against the frozen upstream base, including PRs using an integration ref. Use git merge-tree on the actual PR head and inspect human review comments, linked issue timelines and replacement code. **Respect active maintainer work:** if a maintainer has pushed commits, merged `main`, or actively stepped in on a PR within the last 3 days, do not push to, rebase, force-push, or interfere with that PR branch unless the maintainer explicitly asks for changes (adopt their live PR head in `selection.json` by removing any stale `forkHeadSources` override instead of overwriting their branch); only resume refreshing the PR if the maintainer has been inactive on it for more than 3 days. Resolve base conflicts on the original owned branch only when no recent maintainer intervention is active. Validate the isolated delta, push against the exact reviewed head, and verify the PR head and mergeability again. Resolve interactions between independently clean changes during composition. Record explicit holds and any unresolved conflicts before packaging. A green integration branch alone cannot establish PR mergeability. After publishing a requested revision, verify the PR head and leave one concise English review update with the short SHA, specific changes, checks and any limitations. Ask maintainers to take another look when ready. Check for an existing update on that head first. Respect maintainer holds and avoid duplicate pings. Use a reviewed integration ref for foreign PRs or changes needing earlier selected features. Preserve the original authors and recoverable heads. Skip contributions confirmed in upstream.
4. **Compose, advance master, then package.** Apply each effective selection and its compatibility patches. Validate the full composition and publish its reviewed source to master through the expected-ref procedure below. Verify that the reviewed upstream commit and composition match both fork refs. The default dispatch resolves current upstream again when its plan starts. Follow the run through package verification and publication, then update issue 12. Do not wait for an intermediate `personal-build` run when a newer upstream release or queued fix already requires a new build — cancel the superseded in-progress run immediately and publish one consolidated fresh build.

```sh
gh auth status
gh pr list -R stablyai/orca --author gentslava --state all --limit 500 \
  --json number,title,state,isDraft,baseRefName,headRefOid,mergedAt,closingIssuesReferences,url
gh issue list -R stablyai/orca --author gentslava --state open --limit 500
gh pr list -R gentslava/orca --state open --base master --limit 100
gh issue view 12 -R gentslava/orca
git fetch --no-tags upstream refs/heads/main:refs/remotes/upstream/main
git fetch --no-tags origin refs/heads/main:refs/remotes/origin/main refs/heads/master:refs/remotes/origin/master
git rev-parse upstream/main origin/main origin/master
git rev-list --left-right --count origin/master...upstream/main
```

For an independent mirror update, use the freshly fetched checkout. If ancestry or a lease fails, review the changed refs and recalculate.

```sh
# Run from an isolated checkout of the current fork controls.
node --input-type=module <<'JS'
import { execFileSync } from 'node:child_process'
import { pushPinnedForkRefs } from './config/scripts/fork-upstream-sync.mjs'

const git = (args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const before = git(['rev-parse', 'origin/main'])
const after = git(['rev-parse', 'upstream/main'])
const upstream = git(['ls-remote', 'upstream', 'refs/heads/main']).split('\t')[0]
if (after !== upstream) throw new Error('Refresh upstream/main before moving the mirror')
if (before !== after) {
  pushPinnedForkRefs(process.cwd(), [{ ref: 'refs/heads/main', before, after }], {
    forkUrl: 'origin',
    archiveMain: true
  })
}
JS
git ls-remote origin refs/heads/main refs/heads/archive/fork-rollbacks
```

If the mirror already matches upstream, use the verified current `origin/main`. Before changing `master`, archive and verify its current remote SHA. Advance source-bearing master through verified promotion or the reviewed-source procedure below.

## Review the selection

Run the audit below on the live source and compare its `plan.json` with the last successful release plan. The planner records the discovered author inventory in `authorInventory`, resolved decisions in `lifecycle`, source heads in `selections` and `forkFeatures`, and successful upstream ancestry checks in `result.suppliedByUpstream`.

| Field                    | Decision                                                                                                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `seed`                   | Track required historically selected PRs even after closure.                                                                                                      |
| `include`                | Add community work explicitly with a reason. Compare its diff, tests, CI and overlap with the existing composition.                                               |
| `exclude`                | Record why a tracked PR is retired, obsolete or superseded by an explicitly named fork feature.                                                                   |
| `replacements`           | Record a verified successor for a PR whose merge has not supplied the function. Audit the successor's actual behavior and dependents.                             |
| `dependencies`           | Declare required application order. Reconcile stacked work with the lifecycle of each prerequisite.                                                               |
| `retainClosed`           | Keep a required closed PR with a product reason. Use `retainedHeadSources` for a refreshed branch belonging to the original PR.                                   |
| `foreignHeadSources`     | Use a reviewed, owner-maintained branch that descends from the exact foreign PR head. Explicit retention is required after closure.                               |
| `forkHeadSources`        | Use a reviewed refresh of our own PR from the same fork. Composition still verifies that it descends from the exact original PR head.                             |
| `reviewedUpstreamMerges` | Record the original head, exact merge SHA, merged time and evidence for previously verified merges with missing metadata. A Git ancestry check remains mandatory. |
| `forkFeatures`           | Name required fork-only branches without an upstream PR and record their purpose.                                                                                 |
| `compatibilityPatches`   | List required integration corrections in application order. Keep each correction tied to a real difference between selected components.                           |

A retained PR can use a reviewed continuation branch in the same fork. Record the original closed PR branch in `originalRef` and the continuation in `ref`. The planner still requires the fetched continuation to descend from the exact closed PR head.

Every contribution PR must reference an issue that describes its change. Search open and closed issues and PRs first, reuse an existing match, and open an issue before a PR only when a match is missing. Use the [Orca upstream contribution skill](skills/orca-upstream-pr/SKILL.md) for publication, inline English screenshots and the current upstream template.

The workflow discovers open main-targeted PRs by the configured author, including drafts, and tracks those PRs after closure. Review new discoveries as well as closed, merged and retargeted PRs. A new upstream merge requires verification of the relevant code after later refactors. Inspect relevant community PRs with `gh pr list -R stablyai/orca --state open --limit 100` and `gh pr view NUMBER -R stablyai/orca`. Give priority to regressions affecting required behavior and package compatibility. Record product choices without an established priority for owner review while working through unrelated changes.

### Decide whether a PR still belongs

Start with the user-visible problem. Before refreshing a PR head, compare the PR diff and the conflicting paths with the frozen upstream tree. Use the merge base and conflict stages to understand the original intent, then follow relevant commits, moved code, tests and replacement PRs. Exercise the original reproduction or inspect equivalent behavior on the affected clients. Check shared contracts when the issue crosses desktop, Android, iOS or paired hosts. A conflict can be ordinary code drift, a partial upstream fix or a different implementation of the same behavior.

Read the PR and every linked issue, including closed issues. Inspect the issue’s state reason, closing comment, timeline and linked fixes. Use `gh pr view NUMBER -R stablyai/orca`, `gh issue view NUMBER -R stablyai/orca --comments` and `gh api repos/stablyai/orca/issues/NUMBER --jq .state_reason`. Confirm what landed against the frozen upstream SHA. Record the disposition, relevant issue or commit, and the remaining behavior in the selection record, plan or issue 12.

- **Upstream covers the problem.** Retire the fork delta and close our open upstream PR with a thank-you note linking what shipped (or the cleaner maintainer replacement PR). Record the verified replacement (`replacements` + `include`) or exclusion in `selection.json` and check downstream selections that depended on the old PR.
- **A community PR is stale or conflicting.** When an open third-party PR solves an important need but is stale, conflicting with `main`, or leaves review findings unresolved, refresh it onto fresh `stablyai/orca:main`, fix the review findings, preserve attribution (`Co-authored-by` and description reference), open a fresh upstream PR linked to the matching issue, and track it in `selection.json`.
- **The linked issue is closed.** Once its disposition is clear, close our open PR tied to the closed issue and record the reason or replacement. Follow an explicit maintainer decision to continue on a reopened or replacement issue. If a distinct problem remains, reuse a matching upstream issue when available. Open a focused issue with a current reproduction when one is missing. Update a matching PR or propose a new PR for the remaining gap.
- **Upstream declined the approach.** Read the maintainer’s rationale. When the user need can be met within that direction, clarify the problem or propose a narrower solution through the existing discussion. If upstream cannot carry a change we still need, track it with a fork issue and fork PR. Record why it remains in the fork in `selection.json` and revisit it when upstream changes.
- **The issue and original fix are still relevant.** Refresh the existing PR. Resolve the actual overlap, preserve both needed behaviors, and check the affected surfaces before selecting the updated head.

Aim to have needed fixes shipped in official Orca. This matters for iOS clients and for desktop users who use the upstream update channel. Preserve recoverable source history while retiring obsolete branches and maintain fork-only work only for requirements that remain unsatisfied.

After verifying a PR's merge is in the live target branch, delete its merged feature branch during the audit. Only delete branches owned by our fork. Check the exact remote head against the PR's recorded head. Check the selection, retained and integration sources, open PR heads and bases, and checked-out worktrees first. If a dependency still needs the branch, keep it and record the reason. Preserve the merged head in the rollback ledger when its exact commit is absent from the target branch's ancestry. Use a lease-protected push to delete the branch, atomically with the archive when needed. Skip a branch already deleted on GitHub. For PRs closed without merge, preserve the branch until its disposition is explicitly reviewed.

Clean obsolete fork maintenance branches during each audit. Check active worktrees, open PR heads and bases, the selection registry and integration refs. Promotion writes backup tips straight to `refs/heads/archive/fork-rollbacks`. Fold any older, redundant generated `archive/main-SHA`, `archive/master-SHA` and `archive/merged-NUMBER-SHA` refs into the same ledger, with the exact names and SHAs in `archived-refs.tsv`. The ledger commit keeps its previous tip and each archived commit as parents. Verify every archived SHA is an ancestor of the new ledger. Move the ledger and delete redundant branches in one atomic push with exact leases. Preserve the active rollback and any branch still in use. Read the ledger with `git fetch origin archive/fork-rollbacks` followed by `git show FETCH_HEAD:archived-refs.tsv`.

A metadata 404 triggers source review. Check `git ls-remote https://github.com/stablyai/orca.git refs/pull/NUMBER/head`, the archived release plan, the claimed merge's ancestry with `git merge-base --is-ancestor`, and the actual diff with `git show` and `git patch-id --stable`. Look up renamed modules and check that the intended behavior survives. Record evidence before adding a reviewed merge or a retained source. An unavailable source remains a blocker.

### Reclaim the update's temporary files

Reuse one control checkout and at most one candidate checkout for the current update. Inspect
individual PRs through fetched refs and `git show` / `git diff`; do not create a clone or install
per PR. Keep receipts, bundles and reports in `ORCA_CHAT_SCRATCH_DIR`; use
`ORCA_CHAT_TEMP_DIR` only for disposable source and builds. Each run gets a new receipt directory,
not a new permanent set of source checkouts.

Use Orca's `ORCA_CHAT_PNPM_STORE_DIR` as the shared dependency store. When an older host does
not provide it, use pnpm's normal shared store. Never configure a per-clone `.pnpm-store`, copy
`node_modules` between clones, or symlink its writable metadata to another checkout. pnpm chooses
filesystem cloning or hardlinks automatically where supported; workspace links remain local.

The planner removes source checkouts it creates in `finally`, on success and failure. Its frozen
bundle and receipts retain review evidence. Leave `--keep-source` and `FORK_BUILD_KEEP_SOURCE`
unset during normal audits and builds. Keep one source only for an active conflict investigation,
record why it is held, and release it when that investigation finishes. Preserve dirty files and
unpublished Git history in the workspace or a verified bundle/patch in scratch before retiring a
source. A checkout supplying Git alternates is held until every dependent is detached or retired.

Orca's automatic budget sweep first removes Git-proven generated data, then preserves and
reclaims inactive whole clones and linked worktrees, even when their chat remains active.
Its private recovery archive under profile state survives chat deletion, with a 30-day / 10 GiB
profile limit (oldest records expire first). It keeps unpublished Git work and changed/private
file payloads; published history and regenerable output are excluded. Keep each record, its bundle
and referenced payloads together. Recovery uses a local published repository, or an explicit
`--fetch-published` option to retrieve missing history. Long-term fork sources belong in published
branches and the rollback ledger, beyond temporary recovery retention. Use the same mechanism for a bounded maintenance pass:

```sh
pnpm reclaim-chat-temp --state-directory "/path/to/Orca/profile" --reclaim-checkouts --chat-key CHAT_KEY --json
pnpm reclaim-chat-temp --state-directory "/path/to/Orca/profile" --reclaim-checkouts --chat-key CHAT_KEY --apply --json
```

The 32-character chat key must identify this update's own temporary namespace. Review the preview
and retain its apply receipt. Whole-copy removal requires verified archival of source, dirty files, local refs and Git
objects. Live copies, alternates suppliers and unknown process state remain protected. It never cleans scratch reports or account data.
Restore a needed copy with `pnpm reclaim-chat-temp --restore-record RECORD --destination NEW_PATH`; the destination must not exist. Never remove a dirty or unpublished copy by hand to meet the budget.
A partial pass is incomplete and can be resumed; do not report its lower-bound measurement as the
whole directory size. Report observed free-space change separately from estimated directory sizes,
since parallel writers, hardlinks and filesystem clones affect the result.

## Compose and diagnose

When a selected fork or retained head was adapted in a checkout containing other chosen features, record its reviewed `integrationBase` in that source entry. Use the full commit SHA of the tested parent tree and inspect `git diff BASE HEAD` before updating the registry. The planner verifies the base is an ancestor of the frozen head and applies that delta. A conflict returns to review with the same base. The plan still records the head SHA, the reviewed base, and the upstream snapshot.

Use a fresh output directory for each run. These commands run from the configuration checkout and require no application dependencies. Put the output directory on a volume with space for a temporary checkout. Set `FORK_BUILD_REFERENCE` to an existing local Orca clone to reuse its Git objects.

```sh
actionlint -config-file config/fork-build/actionlint.yaml .github/workflows/personal-build.yml .github/workflows/fork-preview-macos-arm64.yml
node config/fork-build/plan.mjs --audit --output /tmp/orca-audit
node config/fork-build/plan.mjs --audit --upstream FULL_UPSTREAM_SHA --output /tmp/orca-historical
node config/fork-build/plan.mjs --force --output /tmp/orca-candidate
```

The audit composes without packaging or publishing. Review `report.md` and `plan.json`; a routine audit does not retain its source checkout. Preserve one candidate with `--keep-source` only while an active conflict investigation requires it, and record that exception. Use the plan's upstream and PR heads with `prepareFeatureMerge` from [composition.mjs](composition.mjs) in a disposable checkout to reproduce individual conflict stages. Use `git ls-files -u` and `git show :1:path`, `:2:path`, `:3:path` to compare the common ancestor and both edits. Fix atomic feature incompatibilities on their owner branches or on reviewed fork integration branches. Preserve the intended behavior, upstream contracts and author history. When both inputs only conflict in the combined source, keep the repair in [merge-resolutions](merge-resolutions/README.md) with the three exact input blobs, a reviewed patch and the result digest. Preserve tests that protect invariants. Remove old resolutions or overlays only after verifying that the new tree provides their behavior or that the underlying path was deliberately retired.

Each selected change contributes at most one linear commit above upstream. When the verified merge leaves the tree unchanged, the plan records the selection in `result.unchangedSelections` without creating a commit. Changes whose merge SHA is an ancestor of the frozen upstream are recorded in `result.suppliedByUpstream`. Promotion preserves the remaining fork policy in its own control commit and archives the previous history.

Review updater behavior, compatibility contracts, localization overlays and their baseline inputs. Before every fork update and before promoting `master`, verify that both desktop (`src/renderer/src/i18n/locales/ru.json`) and mobile (`mobile/src/i18n/locales/ru.json`) Russian catalogs have `0 missing` keys against `en.json` (`verify:localization-catalogs` and `verify:mobile-localization`); whenever upstream or selected PRs add untranslated keys, translate them (with all Russian plural forms), submit or refresh an upstream Russian localization PR tracked in `selection.json`, and ensure the composed tree ships complete Russian coverage. Run `git diff --check`, `actionlint`, `oxfmt --check`, `oxlint` on changed files, and `node --test config/fork-build/selection*.test.mjs` after selection edits. Whenever build scripts or worker chunk budgets change, verify `build:release:javascript:desktop` and `build:mobile-web` locally in a temporary worktree before promoting `master`. Create a fork issue and maintenance PR for control changes. Trace the exact failed job and input before retrying it.

Routine updates do not run application test suites locally or in the packaging workflow. The scheduled and default manual runs still verify composition, formatting, localization, typechecking, lint, all required package formats, signing policy and release provenance. The platform jobs share one composed source and build in parallel. Run targeted tests when requested or to diagnose a specific failure. For full qualification, dispatch with `full_tests=true`. A reusable qualification must come from a successful full run on the identical source tree.

## CI maintenance

Keep the platform build commands on upstream's current tooling. Check that macOS, Windows, Android and both Linux architectures consume the same source bundle. Review Actions updates using Dependabot, the official action release notes and the runner images. Official Actions use reviewed stable major tags when allowed by repository policy. Preserve immutable pins where policy requires them or where the trust and compatibility review depends on an exact action revision. Keep source identity independent from tool versions. `plan.json` freezes the configuration SHA, upstream SHA, selected heads, final tree and commit. Package metadata, checksums and verification receipts bind downloads to that identity.

## macOS update channels

The macOS ARM64 updater uses the standard Orca download and restart flow. Its feed selects published personal releases in `gentslava/orca` that contain `latest-mac.yml` and the versioned ARM64 ZIP. The embedded version identifies the signed channel, and the signed bundle also carries the marker the archive and installer verify. Scheduled fork previews use the same DMG for browser and in-app downloads. Quit Orca, open the DMG and drag Orca into Applications. The first transition from ad hoc or local signing may prompt again for Keychain and privacy access.

The ARM64 builder produces an intermediate ad hoc archive pair. A separate read-only job on a fresh macOS runner checks both archives and the source receipt before using the fork's persistent signing certificate. Only the signing step receives the two secrets `ORCA_PREVIEW_P12` (base64) and `ORCA_PREVIEW_PASSWORD` from the `fork-macos-preview-signing` environment restricted to the master branch. No project install, build or application launch runs on that runner. Import into a temporary keychain, sign helpers before the outer app, delete the keychain, and rebuild both archives. The independent release job must check both archives against the certificate pinned in macos-helper-signatures.mjs and the frozen plan. Never publish the intermediate archives or fall back to ad hoc on failure. Keep the identity across releases. A rotation requires an explicit migration and new macOS grants.

This self-signed identity does not grant Apple notarization. Browser downloads can still prompt Gatekeeper. For Apple-notarized packages use the Developer ID procedure below. Windows and Linux personal packages stay on their existing installation paths.

Use a Developer ID Application certificate from the fork owner's Apple Developer team. Keep the team and bundle identifier stable across releases so macOS can retain grants for the app and its signed terminal helper. Configure the repository variable `ORCA_FORK_MAC_TEAM_ID` with the ten-character Team ID. In the `fork-macos-signing` GitHub environment, restrict deployments to `master` and require maintainer approval. Store `MAC_CERTS` (base64 P12), `MAC_CERTS_PASSWORD`, `APPLE_ID` and `APPLE_APP_SPECIFIC_PASSWORD` as environment secrets.

Run a qualification for the intended upstream snapshot and review its complete composed tree, selected heads, and packaging scripts before approving access to the signing environment. Use the full `result.tree` from its plan. A later PR head change requires renewed review because the signing workflow checks that exact tree again.

```sh
gh workflow run personal-build.yml -R gentslava/orca --ref master \
  -f upstream_commit=UPSTREAM_SHA -f tested_run=QUALIFICATION_RUN_ID \
  -f macos_sign_tree=REVIEWED_TREE_SHA -f force_build=true
```

The signing run requires all 11 packages. The macOS archive gates check Developer ID, Team ID, notarization ticket, architecture and the packaged updater marker on the app in both archives. The release stage derives the update manifest from that verified ZIP, including its SHA-512 digest and the minimum supported macOS version. The draft follows the normal promotion and publication gates.

An installed ad hoc preview requires a one-time installation of the first signed release. Use the release DMG or the verified installer with `--release PERSONAL_TAG` to preserve the rollback copy. macOS may ask for permissions or Keychain access when switching signing identity. Before recording signed-updater acceptance, test two consecutive signed builds on Apple Silicon. Grant a protected-folder permission on the first build, let Orca install the second from **Check for Updates**, and verify that the app and terminal helper can still access that folder after restart.

## Android update channel

The personal APK embeds the release plan's build version through its Expo configuration. Both Android checks verify it against the same plan as the signed APK receipt. The Android client checks published personal releases in the fork, validates the package name, Android version code, pinned Expo debug certificate and APK digest from the independent receipt, and opens the direct APK download. Run the Android updater tests when changing the release API, asset names, signing identity or build-version format. Keep the official mobile app's channels separate.

Before recording device acceptance, install two consecutive personal APKs with the same mobile version on an Android device. Check that the first offers the second from the fork and that the update card clears after installing it over the first. A release built before the fork updater was enabled requires a one-time APK download from the fork.

## Release and recovery

```sh
gh workflow run personal-build.yml -R gentslava/orca --ref master -f audit_only=true
gh workflow run personal-build.yml -R gentslava/orca --ref master
gh workflow run personal-build.yml -R gentslava/orca --ref master -f force_build=true
gh workflow run personal-build.yml -R gentslava/orca --ref master -f full_tests=true -f force_build=true
gh run watch RUN_ID -R gentslava/orca --compact --exit-status
gh run view RUN_ID -R gentslava/orca --log-failed
gh api 'repos/gentslava/orca/actions/runs/RUN_ID/jobs?filter=latest' \
  --jq '.jobs[] | select(.name == "plan") | .run_attempt'
gh run download RUN_ID -R gentslava/orca -n personal-source-plan-PLAN_ATTEMPT
```

When the plan job starts, the scheduled and default manual build read current upstream main once and freeze its SHA. After source validation, the workflow mirrors that exact SHA to fork main and applies the composed source to master in an atomic push before platform packaging. All package jobs and release checks use that snapshot even if upstream advances. Publication compares both fork refs with their exact promotion receipts. The status job reports a later upstream tip if it can read one. The next scheduled or manual run uses the tip current at its own start. Concurrently changed fork refs block promotion or publication.

A manual `upstream_commit` selects a full SHA on upstream main's history for audit or maintenance-branch qualification. `audit_only=true` runs composition without packaging. A manual qualification on a maintenance branch runs JavaScript checks and Linux packaging. Windows, macOS, Android, release and promotion require the trusted master workflow.

When reusing a previously qualified tree, pass `-f tested_run=RUN_ID`. An earlier run without full tests is not a qualification proof. The workflow verifies that the prior manual run passed typechecking and the full source suite with matching controls and the identical composed tree. The release still builds and verifies every package. An invalid proof blocks the run.

Use the standard `macos-26` ARM64 image (`macos-latest`) for macOS packaging; `macos-15` suffered repeated 15-minute queue cancellations on the personal account's ARM64 lane. GitHub lists `macos-26` as generally available in its [runner image inventory](https://github.com/actions/runner-images#available-images). Capacity cancellations can be retried on that lane while preserving the frozen source and successful platform jobs. Before adopting a newer macOS image, verify its official GitHub label, ARM64 architecture and Xcode support, then update the workflow and these instructions together. Keep all native-helper, archive, updater and independent package checks.

Verify all 11 outputs before staging a draft: macOS ARM64 DMG and ZIP, Windows x64 installer and portable ZIP, Android APK, and AppImage/DEB/RPM for each Linux architecture. The preview policy requires a stable fork certificate for published macOS packages. Windows packages are unsigned and Android uses the pinned Expo debug key. The Android lane blocks if production signing is required. Archive checks validate architecture, package contents, source identity, version and digests. Windows PE versions follow upstream’s major/minor short-version policy; derive them with the source’s canonical helper and verify the full preview version separately from `app.asar/package.json`. Report hardware, display and authenticated provider acceptance separately.

For an owner-directed release, put the inspected application on master before packaging. Keep one linear commit per effective selection, one combined compatibility and localization commit when needed, and the policy-only commit at the tip. Archive both previous branch refs and use the same expected-ref protections as normal promotion. For a manual build of that exact source, set `reviewed_source` to `git rev-parse origin/master^`. Record full `Upstream:` and `Reviewed-Source:` lines in the policy commit. The planner rereads live upstream and the selected PR heads. The explicit reviewed source keeps the upstream snapshot in its master receipt. The mirror must match that snapshot, and the planner verifies that it is an ancestor of the observed upstream tip. Later upstream commits are recorded for the next run. Dispatch without `reviewed_source` when the intention is to compose a newer snapshot. The planner rejects differences in source ancestry, selected identities, commit order, or the policy-only paths. The built tree inherits the compatibility decisions from that reviewed composition and still goes through the same source validation, package verification and branch leases.

Scheduled and manual releases can replay the previous approved linear source from the master receipt when the current PR identities, heads and order still match. The planner verifies ancestry, the control-only tip and every selected commit against the live plan. On new upstream it uses Git rebase and merges independent translation keys with the catalog resolver. Changed selections, overlapping translation values, application conflicts or an empty selection fall back to full composition. Inspect `plan.replay` for the previous source and any fallback reason. Explicit snapshot and audit runs exercise full composition. A replay goes through normal static and package verification and the same exact-source checks.

Exact-source validation precedes the isolated promotion job. It uses `FORK_SYNC_DEPLOY_KEY` to advance fork main and master and record both prior tips in the rollback ledger in one atomic push. Package jobs use the shared JavaScript bundle from that pinned source. The staging job waits for all platform verification and uploads the complete verified draft asset set for the frozen plan. The final job checks live promoted refs and publishes that draft. The status job records success only after both operations have succeeded. Keep the last good release and archive refs available.

After that status update, the retention job verifies the current published release against the source plan, package inventory and live ledger. It resolves the verified current release by its exact tag because the general release list can lag publication. It keeps that release and the most recently published previous verified release, removes older published personal prereleases, and removes older drafts from confirmed failed, cancelled or timed-out personal workflow runs. It rechecks each draft and its exact run attempt before deletion. Active and newer drafts, other releases, Git tags and archive branches are preserved. A failed or skipped publication never reaches cleanup, so the last working downloads remain available until their replacement is verified and live. Inspect `personal-release-retention/release-retention.json` for the deletion receipt. To preview the same policy, run `node config/fork-build/release-retention.mjs PLAN_DIRECTORY` with the successful run's `GITHUB_REPOSITORY`, `GITHUB_REF`, `GITHUB_SHA`, `GITHUB_RUN_ID` and both result variables. The trusted workflow passes `--apply` after publishing.

On failed planning, download the source plan and inspect its lifecycle and conflict evidence. When present, `diagnostic.bundle` contains the partial candidate at `plan.result.commit`. Fetch `plan.upstream` into a disposable Git checkout first, then run `git bundle verify /path/to/diagnostic.bundle` and `git fetch /path/to/diagnostic.bundle refs/heads/personal-candidate:refs/heads/diagnosis`. On build or verification failure, inspect the failed platform job and rerun it with `gh run rerun RUN_ID --failed -R gentslava/orca` once any transient failure is understood. A source/configuration fix requires new checks. If release staging or publishing fails, inspect the existing draft and its verified asset identities. Rerun the failed jobs of the same run to resume with the same release tag; an already completed promotion is recognized only at the exact candidate and mirror refs. If refs differ, preserve the previous release and recompose from current master. Keep partial drafts and promotion receipts for diagnosis. Do not manually advance production refs around a failure.

After promotion, review open PRs in `gentslava/orca` that target `master`. Verify ancestry or compare the exact delivered configuration and feature behavior when promotion rewrites the history. Close fork PRs whose changes are already in the promoted master and link the release and source plan. Keep a pending integration PR open until its full changes are delivered, and leave upstream contribution PRs for upstream review.

Completion requires green required checks, 11 independently verified packages, a visible release at the tracked tag, a verified promotion receipt matching both live refs, and a current issue 12 ledger. If upstream moved beyond the mirror during the run, record both SHAs for the next update. Report any required stage that remains blocked.

### Local signing for legacy ad hoc images

Use the signed Developer ID lane above when available. For a personal Mac with a local code signing identity, the verified installer can sign the staged copy of an ad hoc preview. Keep the same identity across upgrades. A local key never belongs in a pull request or workflow. Use Keychain Access to create a self-signed code signing identity in the login keychain if one does not already exist. Check its full fingerprint with `security find-identity -p codesigning`. Allow /usr/bin/codesign to use that specific key if macOS prompts. A self-signed identity does not provide Apple notarization or cross-device trust.

Set `ORCA_FORK_LOCAL_SIGN_SHA1` to that 40-digit certificate fingerprint and run `node config/fork-build/install.mjs --release PERSONAL_TAG` from a separate Terminal after quitting Orca. To stage only, provide `--destination` with a new private path ending in `/Orca.app` outside Applications and omit `--launch`. The installer verifies the published image and extracted app before signing the helpers, then the enclosing app. It checks each identifier and certificate, rejects hash-only designated requirements and verifies the whole bundle. An already signed local installation requires the same key. Raw ad hoc DMGs remain unmodified. Dragging a raw preview over the local installation would discard its stable identity.

After the first identity change, grant Computer Use Accessibility and Screen Recording if required. Check `orca computer permissions --json` on two consecutive upgrades. On each one inspect `codesign -d -r- "/Applications/Orca.app/Contents/Resources/Orca Computer Use.app"`. The identifier and certificate requirement must match on both. Never reset TCC automatically.
