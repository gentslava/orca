import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { useAppStore } from '@/store'
import { useTabBarRuntimeModel } from '../tab-bar/model/use-tab-bar-runtime-model'
import { useTabBarCreateMenuController } from '../tab-bar/create-menu/use-tab-bar-create-menu-controller'
import { useTabBarCreateMenuShell } from '../tab-bar/create-menu/use-tab-bar-create-menu-shell'
import { resolveClientHostedBrowserRowStripGroupId } from '../tab-bar/browser-tabs/client-hosted-browser-row-strip-placement'
import { useClientHostedBrowserRows } from '@/runtime/browser/client-hosting/client-hosted-browser-row-state'
import { useTabGroupWorkspaceModel } from '../tab-group/workspace-model/useTabGroupWorkspaceModel'
import { WorkspaceStartActions } from './WorkspaceStartActions'

export function WorkspaceStartPage({
  worktreeId,
  groupId,
  onNewTerminalTab,
  onNewTerminalWithShell,
  onNewBrowserTab,
  onNewSimulatorTab,
  onNewFileTab
}: {
  worktreeId: string
  groupId?: string
  onNewTerminalTab: () => void
  onNewTerminalWithShell: (shell: string) => void
  onNewBrowserTab: () => void
  onNewSimulatorTab?: () => void
  onNewFileTab?: () => void
}) {
  useUiLanguageRevision()
  const runtime = useTabBarRuntimeModel({ worktreeId, groupId })
  const shell = useTabBarCreateMenuShell(worktreeId)
  const menu = useTabBarCreateMenuController({
    ...shell,
    ...runtime,
    newTabMenuOpen: true,
    worktreeId,
    terminalOnly: false,
    onNewTerminalTab,
    onNewTerminalWithShell,
    onNewBrowserTab,
    onNewSimulatorTab,
    onNewFileTab
  })
  return (
    <div className="absolute inset-0 overflow-y-auto bg-background text-foreground scrollbar-sleek">
      <WorkspaceStartActions
        rows={menu.agentMenu.state === 'settled' ? menu.agentMenu.rows : []}
        loading={menu.agentMenu.state === 'loading'}
        options={menu.createMenuOptions}
        onLaunch={(row) => {
          void menu.launchAgentRow(row)
          shell.handleNewTabMenuCloseAutoFocus(
            new Event('closeAutoFocus', { cancelable: true }),
            false
          )
        }}
        onSelect={(option) => {
          menu.handleSelectCreateMenuOption(option)
          shell.handleNewTabMenuCloseAutoFocus(
            new Event('closeAutoFocus', { cancelable: true }),
            false
          )
        }}
        onManageAgents={() => {
          const state = useAppStore.getState()
          state.openSettingsTarget({ pane: 'agents', repoId: null })
          state.openSettingsPage()
        }}
      />
    </div>
  )
}

export function WorkspaceStartPageForGroup({
  worktreeId,
  groupId
}: {
  worktreeId: string
  groupId: string
}) {
  const { commands } = useTabGroupWorkspaceModel({ worktreeId, groupId })
  const ownsClientHostedRows = useAppStoreKey(
    'groupsByWorktree',
    (value) => resolveClientHostedBrowserRowStripGroupId(value[worktreeId] ?? []) === groupId
  )
  const clientHostedRows = useClientHostedBrowserRows(worktreeId)
  if (ownsClientHostedRows && clientHostedRows.length > 0) {
    return null
  }
  return (
    <WorkspaceStartPage
      worktreeId={worktreeId}
      groupId={groupId}
      onNewTerminalTab={commands.newTerminalTab}
      onNewTerminalWithShell={commands.newTerminalWithShell}
      onNewBrowserTab={commands.newBrowserTab}
      onNewSimulatorTab={commands.newSimulatorTab}
      onNewFileTab={commands.newFileTab}
    />
  )
}

export function workspaceAgentTourAnchor(focused: boolean, contentType: string | undefined) {
  return focused ? (
    <div
      className="pointer-events-none absolute inset-x-0 top-1/4 h-px"
      data-contextual-tour-target="workspace-agent-terminal-tip"
      data-active-content-type={contentType}
    />
  ) : null
}
