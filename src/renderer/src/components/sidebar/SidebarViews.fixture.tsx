import { useAppStore } from '@/store'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import { worktreeWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { getWorktreeCardReviewCacheKeys } from './workspace-card/review/worktree-card-review-resolution'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import type { SidebarView } from '../../../../shared/ui-chrome/sidebar-body'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { ConfirmationDialogProvider } from '../dismiss/confirmation/confirmation-dialog'
import Sidebar from './index'
import {
  conversationRepos,
  conversationSessions,
  conversationStore,
  conversationWorktrees
} from './ProjectConversationList.test-fixture'

const acmeBranches = ['fix/login-redirect', 'feature/csv-export'].map((branch, index) =>
  makeWorktree({
    id: `acme::/projects/acme-${index}`,
    repoId: 'acme',
    path: `/projects/acme-${index}`,
    branch: `refs/heads/${branch}`,
    linkedPR: index === 0 ? 42 : null,
    cliProvenance: index === 0 ? { kind: 'created-by-cli', createdAt: 1 } : undefined,
    displayName: branch.split('/')[1]!,
    lastActivityAt: Date.now() - (index + 1) * 3_600_000
  })
)

function sidebarView(view: SidebarView) {
  const settings = getDefaultSettings('/home/fixture')
  const { hostedReviewCacheKey } = getWorktreeCardReviewCacheKeys(
    acmeBranches[0]!,
    conversationRepos[0],
    settings
  )
  const workspaceId = acmeBranches[0]!.id
  const activeChat = conversationSessions[0]!
  return defineFixture({
    width: 300,
    store: {
      ...conversationStore,
      repos: conversationRepos,
      activeWorktreeId: workspaceId,
      activeWorkspaceKey: worktreeWorkspaceKey(workspaceId),
      activeGroupIdByWorktree: { [workspaceId]: 'main' },
      groupsByWorktree: {
        [workspaceId]: [
          { id: 'main', worktreeId: workspaceId, activeTabId: 'chat', tabOrder: ['chat'] }
        ]
      },
      unifiedTabsByWorktree: {
        [workspaceId]: [
          {
            id: 'chat',
            entityId: activeChat.sessionId,
            groupId: 'main',
            worktreeId: workspaceId,
            executionHostId: 'local',
            contentType: 'agent-session',
            label: activeChat.title,
            customLabel: null,
            color: null,
            sortOrder: 0,
            createdAt: 0
          }
        ]
      },
      worktreesByRepo: {
        acme: [conversationWorktrees[0]!, ...acmeBranches],
        example: [conversationWorktrees[1]!]
      },
      settings: { ...settings, uiLanguage: 'en' },
      hostedReviewCache: {
        [hostedReviewCacheKey]: {
          fetchedAt: Date.now(),
          data: {
            provider: 'github',
            number: 42,
            title: 'Fix the login redirect',
            url: 'https://github.com/example/acme/pull/42',
            state: 'open',
            updatedAt: new Date().toISOString(),
            status: 'success',
            mergeable: 'MERGEABLE'
          }
        }
      },
      groupBy: 'repo',
      sidebarOpen: true,
      startupWorktreeRefreshCompleted: true,
      sidebarView: view,
      sidebarBody: view
    },
    setup: () => {
      stubBots([])
      if (view === 'conversations') {
        const now = Date.now()
        const states = ['done', 'done', 'working', 'waiting', 'blocked'] as const
        const keys = states.map((_, index) => chatPaneKey(conversationSessions[index]!.sessionId))
        useAppStore.setState((state) => ({
          agentStatusByPaneKey: state.agentStatusByPaneKey.replace(
            states.map((status, index) => [
              keys[index]!,
              {
                paneKey: keys[index]!,
                state: status,
                prompt: '',
                stateStartedAt: now,
                updatedAt: now,
                stateHistory: []
              }
            ])
          ),
          agentStatusEpoch: state.agentStatusEpoch + 1,
          acknowledgedAgentsByPaneKey: { [keys[0]!]: now, [keys[3]!]: now }
        }))
      }
      window.api.aiVault.listSessions = async () => ({
        sessions: conversationSessions.map((session, index) => ({
          ...session,
          cwd: index === 0 ? acmeBranches[0]!.path : session.cwd,
          structuredSession: {
            workspaceId: index === 0 ? workspaceId : conversationWorktrees[0]!.id,
            sessionId: session.sessionId
          }
        })),
        issues: [],
        scannedAt: '2026-10-26T00:00:00Z'
      })
      window.api.aiVault.cancelListSessions = async () => {}
    },
    interact: async (frame) => {
      for (
        let i = 0;
        i < 60 && !frame.querySelector('[data-conversation-id], [data-worktree-id]');
        i++
      ) {
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    },
    render: () => (
      <ConfirmationDialogProvider>
        <div className="flex" style={{ height: 720 }}>
          <Sidebar
            worktreeScrollOffsetRef={{ current: 0 }}
            worktreeScrollAnchorRef={{ current: null }}
          />
        </div>
      </ConfirmationDialogProvider>
    )
  })
}

export const projects = sidebarView('workspaces')
export const sessions = sidebarView('conversations')
