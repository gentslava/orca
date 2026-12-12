import { InFlightPromiseDedupe } from '../../../shared/concurrency/in-flight-promise-dedupe'
import {
  mergeWorkspaceCleanupRulesInput,
  type WorkspaceCleanupRules
} from '../../../shared/workspace-cleanup/workspace-cleanup-policy'
import type { WorkspaceCleanupPreview } from '../../../shared/workspace-cleanup/workspace-cleanup-run'
import type { DecidedCleanupWorkspace } from './workspace-cleanup-enabled-rules'

export function createWorkspaceCleanupPreviewReader(
  readRules: () => WorkspaceCleanupRules,
  evaluate: (rules: WorkspaceCleanupRules, at: number) => Promise<DecidedCleanupWorkspace[]>
): (rules?: unknown) => Promise<WorkspaceCleanupPreview> {
  const previews = new InFlightPromiseDedupe<WorkspaceCleanupPreview>(0)
  return (rules) => {
    const effective =
      rules !== undefined ? mergeWorkspaceCleanupRulesInput(readRules(), rules) : readRules()
    return previews.run(JSON.stringify(effective), async () => {
      const evaluatedAt = Date.now()
      const decided = await evaluate(effective, evaluatedAt)
      return { evaluatedAt, rows: decided.map(({ ref, evaluation }) => ({ ...ref, evaluation })) }
    })
  }
}
