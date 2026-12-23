import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { BotAutomationIndex } from './workspace-cleanup-bot-automation-index'
import type { WorkspaceCleanupCatalogCheck } from '../../ipc/workspace-cleanup/workspace-cleanup-progress-emitter'
import type { WorkspaceCleanupGitEvidencePass } from '../../ipc/workspace-cleanup/workspace-cleanup-git-evidence-reuse'
import { scanWorkspaceCleanup } from '../../ipc/workspace-cleanup/workspace-cleanup-scan'
import {
  WORKSPACE_CLEANUP_TARGET_BATCH_LIMIT,
  type WorkspaceCleanupCandidate
} from '../../../shared/workspace-cleanup/workspace-cleanup'
import {
  normalizeExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../shared/execution-host/execution-host'

export async function scanTargets(
  store: RuntimeStore,
  runtime: OrcaRuntimeService,
  worktreeIds: string[],
  signal: AbortSignal | undefined,
  readAutomationIndex: () => BotAutomationIndex,
  gitEvidenceReuse: WorkspaceCleanupGitEvidencePass | undefined,
  catalogCheck: WorkspaceCleanupCatalogCheck
): Promise<Map<string, WorkspaceCleanupCandidate>> {
  const candidates = new Map<string, WorkspaceCleanupCandidate>()
  const verified = catalogCheck === 'verify' ? new Set<string>() : undefined
  for (let start = 0; start < worktreeIds.length; start += WORKSPACE_CLEANUP_TARGET_BATCH_LIMIT) {
    const batch = worktreeIds.slice(start, start + WORKSPACE_CLEANUP_TARGET_BATCH_LIMIT)
    // Re-stat activity: a time rule must not fire on a stale persisted stamp.
    const result = await scanWorkspaceCleanup(
      store,
      { worktreeIds: batch, refreshActivity: true },
      // Without the orchestration store the scan can't prove a worker was released.
      {
        signal,
        getOrchestrationDb: () => runtime.getExistingOrchestrationDb(),
        findAutomationRun: (runId) => {
          const runRead = readAutomationIndex().readRun(runId)
          return runRead.status === 'ok' ? runRead.run : undefined
        },
        gitEvidenceReuse,
        catalogCheck: (repoId) => (verified?.has(repoId) ? 'reuse' : catalogCheck)
      }
    )
    for (const candidate of result.candidates) {
      // A same-id repo row on another host scans too; only this host's checkout is evidence here.
      if (normalizeExecutionHostId(candidate.executionHostId) === LOCAL_EXECUTION_HOST_ID) {
        verified?.add(candidate.repoId)
        candidates.set(candidate.worktreeId, candidate)
      }
    }
  }
  return candidates
}
