import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { getRepoExecutionHostId } from '#shared/execution-host/execution-host'
import { getManualRepoOrder } from '#shared/repository/manual-repo-order'
import type { Repo } from '#shared/repository/repo-types'
import type { AiVaultSession } from '#shared/ai-vault/contracts/ai-vault-types'
import { resolveAiVaultSessionRowChatActions } from '../right-sidebar/ai-vault/session-actions/ai-vault-session-chat-action'
import type { ProjectConversationListProps } from './ProjectConversationList'
import type { ConversationProjectGroup } from './project-conversation-groups'

export function openProjectConversation(
  props: ProjectConversationListProps,
  session: AiVaultSession
): void {
  if (session.structuredSession) {
    props.onResume(session, session.structuredSession.workspaceId)
    return
  }
  const actions = resolveAiVaultSessionRowChatActions({
    session,
    originalPaneTarget: props.getOriginalPaneTarget(session),
    structuredSessionOpen: props.isStructuredSessionOpen(session),
    resumeState: props.getSessionResumeState(session),
    resumeInChat: props.getSessionResumeInChat(session),
    searchHit: props.searchHits?.get(session.id)
  })
  if (actions.canJumpToOriginalPane) {
    props.onJumpToOriginalPane(session)
  } else if (actions.resumeInNewChatWorkspaceId) {
    props.onResumeInNewChat(session, actions.resumeInNewChatWorkspaceId)
  } else if (actions.resumeWorktreeId) {
    props.onResume(session, actions.resumeWorktreeId)
  } else if (session.filePath) {
    props.onOpenLog(session)
  }
}

export function reorderConversationProjectGroup({
  repos,
  visibleGroups,
  group,
  direction,
  errorMessage
}: {
  repos: readonly Repo[]
  visibleGroups: readonly ConversationProjectGroup[]
  group: ConversationProjectGroup
  direction: -1 | 1
  errorMessage: string
}): void {
  const index = visibleGroups.findIndex((item) => item.key === group.key)
  const target = visibleGroups[index + direction]
  if (!target) {
    return
  }
  const all = [...repos]
  const isGroupRepo = (repo: Repo) =>
    getRepoExecutionHostId(repo) === group.executionHostId && group.repoIds.has(repo.id)
  const block = all.filter(isGroupRepo)
  const rest = all.filter((repo) => !isGroupRepo(repo))
  const targetIndexes = rest.flatMap((repo, i) =>
    getRepoExecutionHostId(repo) === target.executionHostId && target.repoIds.has(repo.id)
      ? [i]
      : []
  )
  if (!targetIndexes.length) {
    return
  }
  const insertion = direction < 0 ? targetIndexes[0]! : targetIndexes.at(-1)! + 1
  rest.splice(insertion, 0, ...block)
  void useAppStore
    .getState()
    .reorderRepos(
      rest.map((repo) => repo.id),
      getManualRepoOrder(rest)
    )
    .catch(() => toast.error(errorMessage))
}
