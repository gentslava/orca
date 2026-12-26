import { errorMessage } from '../../../shared/errors/error-message'
import type * as bo from '../../telemetry/bot-cleanup-outcomes'
import type { WorkspaceCleanupRules } from '../../../shared/workspace-cleanup/workspace-cleanup-policy'
import type * as cleanup from '../../../shared/workspace-cleanup/workspace-cleanup-run'
import { WorkspaceCleanupScanCancelledError } from '../../ipc/workspace-cleanup/workspace-cleanup-scan-primitives'
import { runWithGitCause } from '../../observability/git-operation-cause'
import { createPassBotAutomationIndex } from './workspace-cleanup-bot-automation-index'
import * as enabledRulesApi from './workspace-cleanup-enabled-rules'
import { measureRemovalSizes } from './workspace-cleanup-removal-sizes'
import { removeWorkspacesForCleanup } from './workspace-cleanup-removal-step'
import * as gate from './workspace-cleanup-run-gate'
import * as evaluation from './workspace-cleanup-runner-evaluation'
import type { WorkspaceCleanupProgress } from './workspace-cleanup-progress'

export async function runWorkspaceCleanupRemovalPass(options: {
  deps: evaluation.WorkspaceCleanupRunnerDeps
  evaluate: ReturnType<typeof evaluation.createWorkspaceCleanupRunnerEvaluation>
  globalRules: () => WorkspaceCleanupRules
  progress: WorkspaceCleanupProgress
  trigger: cleanup.WorkspaceCleanupRunTrigger
  startedAt: number
  hasEnabledRules: boolean
  only?: gate.WorkspaceCleanupScopedSelection
  signal: AbortSignal
}): Promise<{
  rows: cleanup.WorkspaceCleanupRunRow[]
  error?: string
  trRem: { reason: string }[]
  trRes: bo.BotCleanupResultRow[]
  trKept: bo.BotCleanupKeptRow[]
}> {
  const {
    deps,
    evaluate,
    globalRules,
    progress,
    trigger,
    startedAt,
    hasEnabledRules,
    only,
    signal
  } = options
  const rows: cleanup.WorkspaceCleanupRunRow[] = []
  let error: string | undefined
  let [trRem, trKept]: [{ reason: string }[], bo.BotCleanupKeptRow[]] = [[], []]
  let trRes: bo.BotCleanupResultRow[] = []
  const passAutomationIndex = createPassBotAutomationIndex(deps.store, deps.runtime)
  try {
    const pass = only ? undefined : await progress.beginPass(trigger, startedAt)
    // With no rule on every workspace is kept unwatched, so skip the Git reads behind that verdict.
    const decided =
      only || hasEnabledRules
        ? await evaluate(
            globalRules(),
            startedAt,
            passAutomationIndex.read,
            pass,
            undefined,
            only?.ids
          )
        : []
    const { keptRows, keptIds, removals } = enabledRulesApi.partitionDecidedWorkspaceCleanups(
      only ? gate.filterScopedCleanupDecided(decided, only) : decided
    )
    trKept = keptRows
    trRem = removals
    rows.push(...keptRows)
    pass?.commit(keptIds)
    await measureRemovalSizes(removals, signal)
    // Nested checkouts first, so a parent's removal never sweeps a child it did not re-check.
    removals.sort((a, b) => b.ref.path.length - a.ref.path.length)
    const removalResults = await runWithGitCause(evaluation.RUNNER_GIT_CAUSE, undefined, () =>
      removeWorkspacesForCleanup({
        ...deps,
        globalRules,
        removals,
        now: () => Date.now(),
        readAutomationIndex: passAutomationIndex.read,
        expectedBranches: only?.expectedBranches,
        unattended: !only && trigger !== 'run-now' && trigger !== 'cli',
        signal
      })
    )
    for (const { ref, reason, outcome } of (trRes = removalResults)) {
      rows.push({ ...ref, reason, ...outcome })
    }
  } catch (cause) {
    if (!(cause instanceof WorkspaceCleanupScanCancelledError && signal.aborted)) {
      error = errorMessage(cause)
    }
  } finally {
    passAutomationIndex.dispose()
  }
  return { rows, error, trRem, trRes, trKept }
}
