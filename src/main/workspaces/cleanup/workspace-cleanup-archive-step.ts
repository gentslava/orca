import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { queueWorkspaceArchive } from '../../runtime/workspaces/lifecycle/workspace-lifecycle-commands'
import type { WorkspaceCleanupEvaluation } from '../../../shared/workspace-cleanup/workspace-cleanup-evaluation'
import type { WorkspaceCleanupWorkspace } from './workspace-cleanup-run-evidence'
import type { RemovalOutcome } from './workspace-cleanup-removal-step'

export async function archiveCheckedWorkspace(
  runtime: OrcaRuntimeService,
  workspace: WorkspaceCleanupWorkspace,
  selector: string,
  recheck: Extract<WorkspaceCleanupEvaluation, { action: 'archive' | 'delete' }>
): Promise<RemovalOutcome> {
  const hostId = workspace.ref.executionHostId
  const archived = await queueWorkspaceArchive(runtime, selector, hostId, () =>
    runtime.archiveManagedWorktree(selector, {
      ...(hostId ? { hostId } : {}),
      ...(recheck.localBranch ? { expectedLocalBranch: recheck.localBranch } : {})
    })
  )
  return {
    outcome: 'archived',
    reason: recheck.reason,
    branchKept: archived.branch,
    ...(recheck.localBranch ? { branchHeadKept: recheck.localBranch.head } : {})
  }
}
