---
name: orca-fork-update
description: Update and release gentslava/orca when the owner says «Обновляй», «Обнови Orca», «Актуализируй сборку» or «Синхронизируй с upstream». Audit issues and PRs, refresh the upstream mirror and integrations, then advance master, build, verify and publish.
---

# Update the Orca fork

Follow the canonical [fork maintenance runbook](../../MAINTENANCE.md) from an isolated checkout of live fork master. Use [orca-upstream-pr](../orca-upstream-pr/SKILL.md) for issue and PR review, updates, and submissions.

1. **Audit first.** Check open, merged and closed issues and PRs against the previous verified plan and fork issue 12. Find which reported changes are present on live upstream, which open issues still apply, and which closed PRs must be preserved or replaced. Search before opening anything. Reuse matching issues and PRs. Every contribution needs a linked issue. Remove merged feature branches and obsolete fork maintenance branches on every audit. Consolidate generated backup refs in the rollback ledger using the checks in the runbook.
2. **Synchronize the upstream mirror.** Fetch `stablyai/orca:main` and check both remote fork refs. Fast-forward `gentslava/orca:main` with its exact lease and the rollback ledger. Verify the resulting remote SHA against upstream.
3. **Refresh the selection.** Start from the live mirror. Update our selected PRs that need conflict repairs and preserve their issue links. Use reviewed integration refs for foreign and stacked changes. Keep the necessary fork-only patches and remove duplicates only after verifying their behavior in upstream.
4. **Compose master.** Apply the required PRs in dependency order and then the verified compatibility patches. Use the audit receipt to identify conflicts, stale heads and failed overlays. Resolve them on the source branches or in the integration layer that owns the conflict. Repeat the audit against the current snapshot.
5. **Advance master before packaging.** Verify the reviewed composition, preserve the previous master tip and set master to the fresh upstream-based source with an atomic lease. Confirm that master contains the frozen upstream snapshot. Dispatch with `reviewed_source` if the reviewed base matches upstream when planning starts. The default dispatch freezes current upstream itself and synchronizes the reviewed composition before package jobs. Use the default no-suite packaging path. It keeps static checks, 11 package checks, expected refs and provenance. Run `git diff --check` and `actionlint` on changed controls. Use targeted diagnostics for failures. Full test suites require an explicit request with `full_tests=true`.
6. **Finish publication and promotion.** Monitor workflow jobs through source synchronization, package verification and publication. Check that the release and both fork branches correspond to the snapshot in the plan. Record any newer upstream tip for the next run. Continue the current run on its frozen snapshot. Preserve the rollback ledger and the last good release. Confirm the result in issue 12 and report the exact SHAs, run, release and any remaining blocker.

Recover an interrupted update from the current remote refs, worktrees, runs and artifacts before starting again. For an audit-only request use the planner's audit mode and leave publication to the full update.
