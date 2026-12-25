import { parseExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { getConnectionIdFromState } from '@/lib/workspace/ownership/connection-owner-resolution'
import type { getLocalProjectExecutionRuntimeContext } from '@/runtime/hosts/preflight/local-preflight-context'
import type { getExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { readLocalRuntimeCapabilitiesOrUnknown } from '@/runtime/hosts/capabilities/local-runtime-capabilities'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { lastVerifiedRuntimeStatus } from '../../../../../../shared/remote-runtime/host-status/runtime-host-status'
import type { AppState } from '@/store/types'
import {
  readRuntimeStatuses,
  runtimeHostStatusEntry,
  type RuntimeStatuses
} from '@/store/slices/runtime-status/views/runtime-status-owner'
import type { AgentLaunchRoutingInput } from '@/lib/agent-session/launch/routing/agent-launch-routing'

export type AgentLaunchRouteStore = {
  settings?: AgentLaunchRoutingInput['settings']
  /** Pinned by a route view; absent, routes read host statuses from their owner. */
  hostStatuses?: RuntimeStatuses
  /** Workspace roots distinguish a root cwd from a custom one; place these first so intersection lookups retain full records. */
  worktreesByRepo?: AppState['worktreesByRepo']
  folderWorkspaces?: AppState['folderWorkspaces']
} & Parameters<typeof getExecutionHostIdForWorktree>[0] &
  Parameters<typeof getLocalProjectExecutionRuntimeContext>[0] &
  Parameters<typeof getConnectionIdFromState>[0]

export const AGENT_LAUNCH_ROUTE_STATE_KEYS = [
  'settings',
  'worktreesByRepo',
  'folderWorkspaces',
  'repos',
  'detectedWorktreesByRepo',
  'projectGroups',
  'restoredRuntimeHostIdByWorkspaceSessionKey',
  'activeWorktreeId',
  'activeWorkspaceExecutionHostId',
  'runtimeEnvironments',
  'runtimeEnvironmentCatalogHydrated',
  'removedRuntimeEnvironmentIds',
  'wslMovedProjects',
  'activeRepoId',
  'projects'
] as const satisfies readonly (keyof AgentLaunchRouteStore & keyof AppState)[]
type AgentLaunchRouteStateKey = (typeof AGENT_LAUNCH_ROUTE_STATE_KEYS)[number]
type AgentLaunchRouteKey = AgentLaunchRouteStateKey | 'hostStatuses'
// Completeness, not just membership: a reader input missing from the list fails to compile.
type AssertNoMissingRouteKey<T extends never> = T
export type AgentLaunchRouteKeysAreComplete = AssertNoMissingRouteKey<
  Exclude<keyof AgentLaunchRouteStore, AgentLaunchRouteKey>
>
export type AgentLaunchRouteView = { [K in AgentLaunchRouteStateKey]: AppState[K] } & {
  hostStatuses: RuntimeStatuses
}

const agentLaunchRouteInputsChanged = (
  state: AppState,
  statuses: RuntimeStatuses,
  previous: AgentLaunchRouteView
): boolean => statuses !== previous.hostStatuses || routeStateKeysChanged(state, previous)

function routeStateKeysChanged(state: AppState, previous: AgentLaunchRouteView): boolean {
  for (const key of AGENT_LAUNCH_ROUTE_STATE_KEYS) {
    if (state[key] !== previous[key]) {
      return true
    }
  }
  return false
}

/** A fresh route view, for render-time readers whose statuses may be a retained view's frozen map. */
export function buildAgentLaunchRouteView(
  state: AppState,
  statuses: RuntimeStatuses
): AgentLaunchRouteView {
  return {
    settings: state.settings,
    hostStatuses: statuses,
    worktreesByRepo: selectWorktreesByRepo(state),
    folderWorkspaces: selectFolderWorkspaces(state),
    repos: state.repos,
    detectedWorktreesByRepo: selectDetectedWorktreesByRepo(state),
    projectGroups: state.projectGroups,
    restoredRuntimeHostIdByWorkspaceSessionKey: state.restoredRuntimeHostIdByWorkspaceSessionKey,
    activeWorktreeId: state.activeWorktreeId,
    activeWorkspaceExecutionHostId: state.activeWorkspaceExecutionHostId,
    runtimeEnvironments: state.runtimeEnvironments,
    runtimeEnvironmentCatalogHydrated: state.runtimeEnvironmentCatalogHydrated,
    removedRuntimeEnvironmentIds: state.removedRuntimeEnvironmentIds,
    wslMovedProjects: state.wslMovedProjects,
    activeRepoId: state.activeRepoId,
    projects: state.projects
  }
}

let lastRouteView: AgentLaunchRouteView | undefined
/** The live selectors' shared view, kept while its inputs are unchanged. */
export function selectAgentLaunchRouteView(
  state: AppState,
  statuses: RuntimeStatuses
): AgentLaunchRouteView {
  if (!lastRouteView || agentLaunchRouteInputsChanged(state, statuses, lastRouteView)) {
    lastRouteView = buildAgentLaunchRouteView(state, statuses)
  }
  return lastRouteView
}

/** The route store for these statuses; only a retained view's frozen map needs a pinned view. */
export function agentLaunchRouteStoreFor(
  state: AppState,
  statuses: RuntimeStatuses
): AppState | AgentLaunchRouteView {
  // The live map needs no pinned view: routes read the owner's statuses themselves.
  return statuses === readRuntimeStatuses() ? state : buildAgentLaunchRouteView(state, statuses)
}

/** Host statuses a route reads: the view's pinned snapshot, else the owner's. */
export function routeHostStatuses(store: Pick<AgentLaunchRouteStore, 'hostStatuses'>) {
  return store.hostStatuses ?? readRuntimeStatuses()
}

export function resolveHostCapabilities(
  store: Pick<AgentLaunchRouteStore, 'hostStatuses'>,
  executionHostId: string
): readonly string[] | null {
  return hostCapabilitiesFrom(routeHostStatuses(store), executionHostId)
}

/** A host's verified capabilities read from these statuses; the local host reads its own. */
export function hostCapabilitiesFrom(
  statuses: RuntimeStatuses,
  executionHostId: string
): readonly string[] | null {
  const host = parseExecutionHostId(executionHostId)
  return host?.kind === 'runtime'
    ? (lastVerifiedRuntimeStatus(runtimeHostStatusEntry(statuses, host.environmentId))
        ?.capabilities ?? null)
    : readLocalRuntimeCapabilitiesOrUnknown()
}
