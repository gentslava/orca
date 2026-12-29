import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useClientHostedBrowserRows } from '@/runtime/browser/client-hosting/client-hosted-browser-row-state'
import { resolveClientHostedBrowserRowStripGroupId } from '../tab-bar/browser-tabs/client-hosted-browser-row-strip-placement'
import { WorkspaceStartPage } from '../workspace-start/WorkspaceStartPage'
import { useTabGroupWorkspaceModel } from './workspace-model/useTabGroupWorkspaceModel'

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
