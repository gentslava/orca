import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { useConversationKeyboard } from './use-conversation-keyboard'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import { useAppStoreKey, useAppStoreFields } from '@/store/use-app-store-keys'
import { useMemo, useState, type ComponentProps, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUp, ArrowDown, FolderPlus } from 'lucide-react'
import type { ExecutionHostScope } from '../../../../shared/execution-host/execution-host'
import { useRepos } from '@/store/repos/use-repository-catalog'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { useProjectHostSetupProjection } from '@/store/projects/use-project-host-setup-projection'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { ConversationProjectMenu } from './ConversationProjectMenu'
import type { AiVaultSessionVirtualList } from '../right-sidebar/ai-vault/session-list/AiVaultSessionVirtualList'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { AiVaultSessionProject } from '../../../../shared/ai-vault/session-display/ai-vault-session-filters'
import { conversationPreferenceKey } from '../../../../shared/conversation-navigation-preferences'
import {
  projectConversations,
  PROJECT_CONVERSATION_PAGE_SIZE
} from '../../../../shared/project-conversation-list'
import { useConversationPreferences } from './use-conversation-preferences'
import { ConversationFolders } from './ConversationFolders'
import { ProjectGroupNameDialog } from './worktree-list/rows/ProjectGroupNameDialog'
import { ProjectConversationHeader } from './ProjectConversationHeader'
import { ProjectConversationRow } from './ProjectConversationRow'
import { ProjectConversationSection } from './ProjectConversationSection'
import { SidebarConversationStart } from './SidebarConversationStart'
import {
  openProjectConversation,
  reorderConversationProjectGroup
} from './project-conversation-actions'
import {
  buildConversationProjectGroups,
  type ConversationProjectGroup
} from './project-conversation-groups'

export type ProjectConversationListProps = ComponentProps<typeof AiVaultSessionVirtualList> & {
  sessionProjects?: ReadonlyMap<string, AiVaultSessionProject>
  executionHostScope?: ExecutionHostScope
}

export function ProjectConversationList(props: ProjectConversationListProps): React.JSX.Element {
  const t = useTranslate()
  useTranslation()
  const repos = useRepos()
  const worktrees = useAllWorktrees()
  const folderWorkspaces = useAppStoreKey('folderWorkspaces')
  const activeExecutionHostId = useAppStoreKey('activeWorkspaceExecutionHostId')
  const catalog = useProjectHostSetupProjection()
  const order = useAppStoreKey('projectOrderBy')
  const manualOrder = useAppStoreKey('manualRepoOrder')
  const personalProjectOrder = useAppStoreKey('personalProjectOrder')
  const activeWorkspaceId = useAppStoreKey('activeWorktreeId')
  const activeTab = useAppStoreFields(
    ['activeWorktreeId', 'activeGroupIdByWorktree', 'groupsByWorktree', 'unifiedTabsByWorktree'],
    (state) =>
      state.activeWorktreeId ? selectActiveTabForWorktree(state, state.activeWorktreeId) : null
  )
  const {
    preferences,
    foldersSupported,
    saveFolders,
    setPreference,
    projectVisibilitySupported,
    setProjectHidden
  } = useConversationPreferences()
  const [creating, setCreating] = useState<{ key: string; label: string } | null>(null)
  const add = t('conversationFolders.add', 'New folder')
  const [archived, setArchived] = useState(false)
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
        personalProjectOrder,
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
      personalProjectOrder,
      activeWorkspaceId
    ]
  )
  const { listRef, onKeyDown } = useConversationKeyboard(props.keyboardRef)
  const query = props.query?.trim() ?? ''
  const visibleGroups = groups.filter(
    (group) =>
      !preferences.hiddenProjects?.[group.key] &&
      (!(query || archived) || group.sessions.length > 0)
  )
  const move = (group: ConversationProjectGroup, direction: -1 | 1) =>
    reorderConversationProjectGroup({
      repos,
      visibleGroups,
      group,
      direction,
      errorMessage: t('sidebar.projectOrder.saveFailed', 'Could not save project order')
    })
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ProjectConversationHeader
        order={order}
        archived={archived}
        loading={props.loading}
        hasVisibleGroups={visibleGroups.length > 0}
        hiddenProjects={preferences.hiddenProjects}
        onToggleArchived={() => setArchived(!archived)}
        onRestoreProject={
          projectVisibilitySupported
            ? (key, label) => void setProjectHidden(key, label, false)
            : undefined
        }
      />
      <div
        ref={listRef}
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-3 scrollbar-sleek"
        onKeyDown={onKeyDown}
      >
        {visibleGroups.map((group, index) => {
          const tree =
            foldersSupported && !query && !archived
              ? preferences.projectFolders?.[group.key]
              : undefined
          const renderRow = (session: AiVaultSession, moveButton?: ReactNode) => (
            <ProjectConversationRow
              key={conversationPreferenceKey(session)}
              session={session}
              move={moveButton}
              preference={preferences.entries[conversationPreferenceKey(session)]}
              selected={
                activeTab?.contentType === 'agent-session' &&
                activeTab.entityId === session.structuredSession?.sessionId &&
                (activeTab.executionHostId ?? 'local') === session.executionHostId
              }
              liveState={props.getSessionLiveState(session)}
              onOpen={() => openProjectConversation(props, session)}
              onPreference={(patch) => setPreference(conversationPreferenceKey(session), patch)}
            />
          )
          const size = query
            ? group.sessions.length
            : (pageSizes[group.key] ?? PROJECT_CONVERSATION_PAGE_SIZE)
          const collapsed = !query && props.collapsedGroups.has(group.key)
          return (
            <ProjectConversationSection
              key={group.key}
              label={group.label}
              icon={group.repo?.repoIcon}
              collapsed={collapsed}
              onToggle={() => props.onToggleGroup(group.key)}
              more={!tree?.folders.length && group.sessions.length > size}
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
                  {foldersSupported && !archived && !query ? (
                    <DropdownMenuItem
                      onSelect={() => setCreating({ key: group.key, label: group.label })}
                    >
                      <FolderPlus className="size-3.5" />
                      {add}
                    </DropdownMenuItem>
                  ) : null}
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
              {tree?.folders.length ? (
                <ConversationFolders
                  tree={tree}
                  revision={preferences.revision}
                  sessions={group.sessions}
                  getStatus={props.getSessionLiveState}
                  save={(change) =>
                    saveFolders({ projectKey: group.key, revision: preferences.revision, change })
                  }
                  renderRow={renderRow}
                />
              ) : (
                group.sessions.slice(0, size).map((session) => renderRow(session))
              )}
              {group.sessions.length === 0 && !props.loading ? (
                <p className="py-1 pl-7 text-xs text-muted-foreground">
                  {t('projectConversations.noChats', 'No chats yet')}
                </p>
              ) : null}
            </ProjectConversationSection>
          )
        })}
        {creating ? (
          <ProjectGroupNameDialog
            open
            title={add}
            description={creating.label}
            initialName=""
            confirmLabel={add}
            onOpenChange={(open) => {
              if (!open) {
                setCreating(null)
              }
            }}
            onSubmit={async (name) => {
              const ok = await saveFolders({
                projectKey: creating.key,
                revision: preferences.revision,
                change: { action: 'create', id: createNonSecureContextUuid(), parent: null, name }
              })
              if (!ok) {
                throw new Error('Folder edit rejected')
              }
            }}
          />
        ) : null}
        {visibleGroups.length === 0 ? (
          <p className="px-2 py-4 text-sm text-muted-foreground">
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
