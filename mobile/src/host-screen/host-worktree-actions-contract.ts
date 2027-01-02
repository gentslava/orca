import type { useRouter } from 'expo-router'
import type { useForgetHostClient } from '../transport/connection/host-client-hooks'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { ConnectionState } from '../transport/connection/connection-state'
import type { HostScreenState } from './use-host-screen-state'
import type { ServedProjectSections } from '../worktree/project-sections/project-sections-operations'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'

export type HostWorktreeActionsArgs = {
  client: RpcClient | null
  connState: ConnectionState
  embedded: boolean
  fetchWorktrees: (options?: { allowDuringModal?: boolean }) => Promise<void>
  forgetHostClient: ReturnType<typeof useForgetHostClient>
  hostCapabilities: readonly string[]
  hostId: string | undefined
  leaveHostList: () => void
  listElsewhere: boolean
  onRowTaken?: (row: Worktree, taken: boolean | 'deleted') => void
  pathname: string
  router: ReturnType<typeof useRouter>
  state: HostScreenState
  projectCatalog?: ServedProjectSections | null
}
