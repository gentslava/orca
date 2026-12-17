import { getActiveSidebarWorkspaceId } from '../../../../shared/workspace/identity/workspace-scope'
import { conversationPaneKey, HiddenConversationAttention } from './ProjectConversationAttention'
import {
  selectActiveTabForWorktree,
  selectFrontTab
} from '@/store/slices/tabs/active-tab-selection'
import { useAppStoreEntry, useAppStoreFields, useAppStoreKey } from '@/store/use-app-store-keys'
import { useMemo, useState, useRef, useImperativeHandle, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUp, ArrowDown } from 'lucide-react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import {
  getRepoExecutionHostId,
  type ExecutionHostScope
} from '../../../../shared/execution-host/execution-host'
import { getManualRepoOrder } from '../../../../shared/repository/manual-repo-order'
import { useRepos } from '@/store/repos/use-repository-catalog'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { useProjectHostSetupProjection } from '@/store/projects/use-project-host-setup-projection'
import type { AiVaultPanelProps } from '../right-sidebar/ai-vault/scope/ai-vault-panel-handle'
import { withoutHiddenRepos } from '../../../../shared/project/catalog/hidden-projects'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { ConversationProjectMenu } from './ConversationProjectMenu'
import { ArchivedConversationsChip, HiddenConversationProjects } from './HiddenConversationProjects'
import type { AiVaultSessionVirtualList } from '../right-sidebar/ai-vault/session-list/AiVaultSessionVirtualList'
import { resolveAiVaultSessionRowChatActions } from '../right-sidebar/ai-vault/session-actions/ai-vault-session-chat-action'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { AiVaultSessionProject } from '../../../../shared/ai-vault/session-display/ai-vault-session-filters'
import { conversationPreferenceKey } from '../../../../shared/conversation-navigation-preferences'
import {
  projectConversations,
  PROJECT_CONVERSATION_PAGE_SIZE
} from '../../../../shared/project-conversation-list'
import { useConversationPreferences } from './use-conversation-preferences'
import { ProjectConversationRow } from './ProjectConversationRow'
import { ProjectConversationSection } from './ProjectConversationSection'
import { SidebarConversationStart } from './SidebarConversationStart'
import {
  buildConversationProjectGroups,
  type ConversationProjectGroup
} from './project-conversation-groups'

export type ProjectConversationListProps = ComponentProps<typeof AiVaultSessionVirtualList> & {
  sessionProjects?: ReadonlyMap<string, AiVaultSessionProject>
  executionHostScope?: ExecutionHostScope
  conversationFilters?: AiVaultPanelProps['conversationFilters']
}
export function ProjectConversationList(props: ProjectConversationListProps): React.JSX.Element {
  const t = useTranslate()
  useTranslation()
  const repos = useRepos()
  const worktrees = useAllWorktrees()
  const folderWorkspaces = useAppStoreFields(['folderWorkspaces'], selectFolderWorkspaces)
  const activeExecutionHostId = useAppStoreKey('activeWorkspaceExecutionHostId')
  const catalog = useProjectHostSetupProjection()
  const order = useAppStoreKey('projectOrderBy')
  const manualOrder = useAppStoreKey('manualRepoOrder')
  const activeWorkspaceId = useAppStoreKey('activeWorktreeId')
  const activeTab = useAppStoreFields(
    [
      'activeView',
      'activeWorkspaceKey',
      'activeWorktreeId',
      'activeGroupIdByWorktree',
      'groupsByWorktree',
      'unifiedTabsByWorktree'
    ],
    (state) => {
      const id = getActiveSidebarWorkspaceId(state.activeWorkspaceKey, state.activeWorktreeId)
      return (
        selectFrontTab(state) ??
        (state.activeView === 'terminal' && id ? selectActiveTabForWorktree(state, id) : null)
      )
    }
  )
  const activeLeafId = useAppStoreEntry(
    'terminalLayoutsByTabId',
    activeTab?.contentType === 'terminal' ? activeTab.entityId : null,
    (layout) => layout?.activeLeafId
  )
  const { preferences, setPreference, projectVisibilitySupported, setProjectHidden } =
    useConversationPreferences()
  const { archived = false, visibleHostIds, onClearArchived } = props.conversationFilters ?? {}
  const filterRepoIds = useAppStoreKey('filterRepoIds')
  const selectedProjects = useMemo(() => {
    if (!filterRepoIds.length) {
      return null
    }
    const ids = new Set(withoutHiddenRepos(repos).map((repo) => repo.id))
    return filterRepoIds.filter((id) => ids.has(id))
  }, [repos, filterRepoIds])
  const [pageSizes, setPageSizes] = useState<Record<string, number>>({})
  const sessions = useMemo(
    () =>
      projectConversations(
        props.groups.flatMap((group) => group.sessions),
        preferences,
        archived
      ),
    [props.groups, preferences, archived]
  )
  const groups = useMemo(
    () =>
      buildConversationProjectGroups({
        sessions,
        sessionProjects: props.sessionProjects ?? new Map(),
        repos,
        worktrees,
        folders: folderWorkspaces,
        activeExecutionHostId,
        executionHostScope: props.executionHostScope,
        catalog,
        order,
        manualOrder,
        activeWorkspaceId
      }),
    [
      sessions,
      props.sessionProjects,
      repos,
      worktrees,
      folderWorkspaces,
      activeExecutionHostId,
      props.executionHostScope,
      catalog,
      order,
      manualOrder,
      activeWorkspaceId
    ]
  )
  const listRef = useRef<HTMLDivElement>(null)
  useImperativeHandle(props.keyboardRef, () => ({
    handleKeyDown: (event) => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const buttons = Array.from(
          listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-conversation-open]') ??
            []
        )
        const focused = document.activeElement
        const index = focused instanceof HTMLButtonElement ? buttons.indexOf(focused) : -1
        const next =
          index === -1
            ? event.key === 'ArrowDown'
              ? 0
              : buttons.length - 1
            : Math.max(
                0,
                Math.min(buttons.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))
              )
        if (buttons[next]) {
          event.preventDefault()
          buttons[next].focus()
        }
      }
    }
  }))
  const query = props.query?.trim() ?? ''
  const visibleGroups = groups.filter(
    (group) =>
      (!visibleHostIds || visibleHostIds.includes(group.executionHostId)) &&
      (!selectedProjects?.length || selectedProjects.some((id) => group.repoIds.has(id))) &&
      !preferences.hiddenProjects?.[group.key] &&
      (!(query || archived) || group.sessions.length > 0)
  )
  const { getOriginalPaneTarget } = props
  const current = useMemo(() => {
    if (activeTab?.contentType !== 'agent-session' && activeTab?.contentType !== 'terminal') {
      return undefined
    }
    const host = activeTab.executionHostId ?? activeExecutionHostId ?? 'local'
    return sessions.find((session) => {
      if (session.executionHostId !== host) {
        return false
      }
      if (activeTab.contentType === 'agent-session') {
        return session.structuredSession?.sessionId === activeTab.entityId
      }
      const pane = !session.structuredSession && getOriginalPaneTarget(session)
      return (
        !!pane &&
        pane.tabId === activeTab.entityId &&
        (!activeLeafId || pane.leafId === activeLeafId)
      )
    })
  }, [sessions, activeTab, activeExecutionHostId, activeLeafId, getOriginalPaneTarget])
  const open = (session: AiVaultSession): void => {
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
  const move = (group: ConversationProjectGroup, direction: -1 | 1) => {
    const index = visibleGroups.findIndex((item) => item.key === group.key)
    const target = visibleGroups[index + direction]
    if (!target) {
      return
    }
    const all = [...repos]
    const isGroupRepo = (repo: (typeof repos)[number]) =>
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
      .catch(() =>
        toast.error(t('sidebar.projectOrder.saveFailed', 'Could not save project order'))
      )
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-end gap-2 px-3 py-0.5 text-muted-foreground empty:hidden">
        {archived ? <ArchivedConversationsChip onClear={onClearArchived} /> : null}
        <HiddenConversationProjects
          projects={preferences.hiddenProjects}
          onRestore={
            projectVisibilitySupported
              ? (key, label) => void setProjectHidden(key, label, false)
              : undefined
          }
        />
      </div>
      {props.loading && visibleGroups.length > 0 ? (
        <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
          {t('projectConversations.loading', 'Loading chats…')}
        </p>
      ) : null}
      <div
        ref={listRef}
        className="worktree-sidebar-scrollbar min-h-0 flex-1 overflow-y-auto overflow-x-hidden pl-1 pt-px pb-3"
        onKeyDown={(event) => {
          if (
            (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') ||
            event.target instanceof HTMLInputElement
          ) {
            return
          }
          const buttons = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>(
              'button[data-conversation-open]'
            )
          )
          const focused = document.activeElement
          const index = focused instanceof HTMLButtonElement ? buttons.indexOf(focused) : -1
          const target = buttons[index + (event.key === 'ArrowDown' ? 1 : -1)]
          if (target) {
            event.preventDefault()
            target.focus()
          }
        }}
      >
        {visibleGroups.map((group, index) => {
          const size = query
            ? group.sessions.length
            : (pageSizes[group.key] ?? PROJECT_CONVERSATION_PAGE_SIZE)
          const collapsed = !query && props.collapsedGroups.has(group.key)
          const shown = group.sessions.slice(0, size)
          const reveal = current && !collapsed && !shown.includes(current)
          if (reveal && group.sessions.includes(current)) {
            shown.push(current)
          }
          const hidden = collapsed
            ? group.sessions
            : group.sessions.slice(size).filter((session) => session !== current)
          return (
            <ProjectConversationSection
              attention={
                hidden.length ? (
                  <HiddenConversationAttention sessions={hidden} getPane={getOriginalPaneTarget} />
                ) : null
              }
              key={group.key}
              label={group.label}
              repo={group.repo}
              icon={group.repo?.repoIcon}
              collapsed={collapsed}
              onToggle={() => props.onToggleGroup(group.key)}
              more={group.sessions.length > shown.length}
              onMore={() =>
                setPageSizes((current) => ({
                  ...current,
                  [group.key]: size + PROJECT_CONVERSATION_PAGE_SIZE
                }))
              }
              newChat={
                !archived && group.workspaceId ? (
                  <SidebarConversationStart
                    worktreeId={group.workspaceId}
                    executionHostId={group.executionHostId}
                    projectName={group.label}
                  />
                ) : undefined
              }
              menu={
                <ConversationProjectMenu
                  group={group}
                  onHide={
                    projectVisibilitySupported
                      ? () => void setProjectHidden(group.key, group.label, true)
                      : undefined
                  }
                >
                  {order === 'manual' ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem disabled={index === 0} onSelect={() => move(group, -1)}>
                        <ArrowUp />
                        {t('projectConversations.moveUp', 'Move up')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={index === visibleGroups.length - 1}
                        onSelect={() => move(group, 1)}
                      >
                        <ArrowDown />
                        {t('projectConversations.moveDown', 'Move down')}
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </ConversationProjectMenu>
              }
            >
              {shown.map((session) => (
                <ProjectConversationRow
                  key={conversationPreferenceKey(session)}
                  session={session}
                  workspaceId={
                    session.structuredSession?.workspaceId ??
                    props.getWorktreeInfo(session)?.worktreeId
                  }
                  preference={preferences.entries[conversationPreferenceKey(session)]}
                  selected={session === current}
                  paneKey={conversationPaneKey(session, getOriginalPaneTarget)}
                  liveState={session.structuredSession ? null : props.getSessionLiveState(session)}
                  onOpen={() => open(session)}
                  onPreference={(patch) => setPreference(conversationPreferenceKey(session), patch)}
                />
              ))}
              {group.sessions.length === 0 && !props.loading ? (
                <p className="py-1 pl-7 text-xs text-muted-foreground">
                  {t('projectConversations.noChats', 'No chats yet')}
                </p>
              ) : null}
            </ProjectConversationSection>
          )
        })}
        {visibleGroups.length === 0 ? (
          <p className="px-3 py-4 text-sm text-muted-foreground">
            {props.loading
              ? t('projectConversations.loading', 'Loading chats…')
              : archived
                ? t('projectConversations.noArchived', 'No archived chats')
                : t('projectConversations.noMatching', 'No matching chats')}
          </p>
        ) : null}
      </div>
    </div>
  )
}
