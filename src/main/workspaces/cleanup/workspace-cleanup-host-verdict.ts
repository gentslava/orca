import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { loadEffectiveWorkspaceHooks } from '../../workspace-hooks/load-effective-workspace-hooks'
import {
  evaluateWorkspaceCleanup,
  type WorkspaceCleanupEvaluation
} from '../../../shared/workspace-cleanup/workspace-cleanup-evaluation'
import type { WorkspaceCleanupWorkspace } from './workspace-cleanup-run-evidence'
import type { BotUsageLimitHoldChecker } from './workspace-cleanup-bot-usage-limit'
import { readWorkspaceCleanupTerminalActivity } from './workspace-cleanup-terminal-activity'

/** The evaluator's verdict plus the checks only a live host can make; any doubt keeps the workspace. */
export async function decideWorkspaceCleanup(
  runtime: OrcaRuntimeService,
  workspace: WorkspaceCleanupWorkspace,
  now: number,
  usageLimitChecker: BotUsageLimitHoldChecker | null
): Promise<WorkspaceCleanupEvaluation> {
  if (workspace.removing) {
    return { action: 'keep', cause: 'removing' }
  }
  const evaluation = evaluateWorkspaceCleanup(workspace.input, workspace.policy, now)
  if (evaluation.action === 'keep') {
    return evaluation
  }
  const { reason } = evaluation
  // An unattended run never runs repo scripts nobody approved, and never skips the teardown they do.
  // The checkout's own orca.yaml can add one the repo root lacks.
  if (
    (await loadEffectiveWorkspaceHooks(workspace.repo))?.scripts.archive ||
    (await loadEffectiveWorkspaceHooks(workspace.repo, workspace.ref.path))?.scripts.archive
  ) {
    return { action: 'keep', cause: 'archive-script', reason }
  }
  const terminals = await readWorkspaceCleanupTerminalActivity(
    runtime,
    workspace.ref.worktreeId,
    workspace.paneAgentStates
  )
  if (terminals !== 'idle') {
    // Probed only for a would-remove verdict; the evaluator still owns the cause and its priority.
    const blocker = terminals === 'running' ? 'running-terminal' : 'terminal-liveness-unknown'
    return evaluateWorkspaceCleanup(
      { ...workspace.input, blockers: [...workspace.input.blockers, blocker] },
      workspace.policy,
      now
    )
  }
  // Cold usage-limit reads run ONLY after every cheaper blocker and live terminal check passed.
  if (usageLimitChecker) {
    const waitOutcome = await usageLimitChecker.checkWorkspace({
      worktreeId: workspace.ref.worktreeId,
      path: workspace.ref.path,
      repo: workspace.repo
    })
    if (waitOutcome !== 'none') {
      const blocker = waitOutcome === 'waiting' ? 'bot-work-active' : 'bot-storage-unverified'
      return evaluateWorkspaceCleanup(
        { ...workspace.input, blockers: [...workspace.input.blockers, blocker] },
        workspace.policy,
        now
      )
    }
  }
  return evaluation
}
