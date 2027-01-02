import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { useAppStore } from '@/store'
import { useTabBarRuntimeModel } from '../tab-bar/model/use-tab-bar-runtime-model'
import { useTabBarCreateMenuController } from '../tab-bar/create-menu/use-tab-bar-create-menu-controller'
import { useTabBarCreateMenuShell } from '../tab-bar/create-menu/use-tab-bar-create-menu-shell'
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
  const shell = useTabBarCreateMenuShell()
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
          shell.runPendingNewTabMenuFocusAfterClose()
        }}
        onSelect={(option) => {
          menu.handleSelectCreateMenuOption(option)
          shell.runPendingNewTabMenuFocusAfterClose()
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
