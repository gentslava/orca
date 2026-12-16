import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreFields, useAppStoreKey, useAppStoreKeyWhen } from '@/store/use-app-store-keys'
import { selectWorkspaceByHostTarget } from '@/store/workspaces/selection/workspace-host-target'
import { getIndexedReposById } from '@/store/repos/repository-catalog-index'
import {
  getRepoExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { hostWorktreeTarget } from '../../../../shared/worktree/host-qualified-identity'
import { WorktreeCardMetaBadges } from './workspace-card/metadata/WorktreeCardMetaBadges'
import {
  getWorktreeCardReviewCacheKeys,
  resolveWorktreeCardReview
} from './workspace-card/review/worktree-card-review-resolution'

export function ConversationWorkspaceBadges({
  workspaceId,
  hostId
}: {
  workspaceId: string
  hostId: ExecutionHostId
}) {
  const t = useTranslate()
  const workspace = useAppStoreFields(
    ['worktreesByRepo', 'folderWorkspaces', 'repos', 'projectGroups'],
    (state) => selectWorkspaceByHostTarget(state, hostWorktreeTarget({ id: workspaceId, hostId }))
  )
  const repo = useAppStoreKey('repos', (repos) =>
    workspace
      ? getIndexedReposById(repos, workspace.repoId).find(
          (row) => getRepoExecutionHostId(row) === hostId
        )
      : undefined
  )
  const settings = useAppStoreKey('settings')
  const keys = workspace && getWorktreeCardReviewCacheKeys(workspace, repo, settings)
  const hosted = useAppStoreKeyWhen(
    Boolean(keys?.hostedReviewCacheKey),
    'hostedReviewCache',
    (cache) => keys && cache[keys.hostedReviewCacheKey],
    undefined
  )
  const github = useAppStoreKeyWhen(
    Boolean(keys?.prCacheKey),
    'prCache',
    (cache) => keys && cache?.[keys.prCacheKey],
    undefined
  )
  if (!workspace) {
    return null
  }
  const { prDisplay } = resolveWorktreeCardReview(workspace, hosted, github, t)
  return (
    <WorktreeCardMetaBadges
      className="pr-0 group-hover/chat:hidden group-focus-within/chat:hidden"
      issue={null}
      linearIssue={null}
      comment={null}
      cliProvenance={workspace.cliProvenance}
      review={prDisplay}
    />
  )
}
