import { runWithGitCause } from '../../observability/git-operation-cause'
import type { WorkspaceCleanupRules } from '../../../shared/workspace-cleanup/workspace-cleanup-policy'
import type { BotAutomationIndex } from './workspace-cleanup-bot-automation-index'
import type { WorkspaceCleanupGitEvidencePass } from '../../ipc/workspace-cleanup/workspace-cleanup-git-evidence-reuse'
import {
  evaluateWorkspaceCleanupPass,
  type DecidedCleanupWorkspace
} from './workspace-cleanup-enabled-rules'

export const RUNNER_GIT_CAUSE = {
  family: 'cleanup',
  reason: 'cleanup-runner',
  cache: 'uncached'
} as const

type CleanupRunContext = Pick<
  Parameters<typeof evaluateWorkspaceCleanupPass>[0],
  'store' | 'runtime' | 'historyDirectory'
>

export function createWorkspaceCleanupRunEvaluator(
  readContext: () => CleanupRunContext,
  signal: AbortSignal
) {
  return (
    globalRules: WorkspaceCleanupRules,
    now: number,
    readAutomationIndex?: () => BotAutomationIndex,
    gitEvidenceReuse?: WorkspaceCleanupGitEvidencePass
  ): Promise<DecidedCleanupWorkspace[]> =>
    runWithGitCause(RUNNER_GIT_CAUSE, undefined, () =>
      evaluateWorkspaceCleanupPass({
        ...readContext(),
        globalRules,
        now,
        reviewNow: () => Date.now(),
        readAutomationIndex,
        gitEvidenceReuse,
        signal
      })
    )
}
