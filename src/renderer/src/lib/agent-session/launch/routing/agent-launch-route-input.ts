import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  toRuntimeExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import { findFirstIndexedWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner-index'
import { requestsCwdOutsideWorkspaceRootForWorkspace } from '../../../../../../shared/shell/launch/terminal-startup-cwd'
import { workspaceKindForWorktreeId } from '../../../../../../shared/agent-launch/contracts/workspace-launch-kind'
import {
  getConnectionIdFromState,
  getRepoConnectionIdFromState
} from '@/lib/workspace/ownership/connection-owner-resolution'
import {
  getLocalProjectExecutionRuntimeContext,
  getLocalRepoProjectExecutionRuntimeContext
} from '@/runtime/hosts/preflight/local-preflight-context'
import { isNativeChatTranscriptLocalReadable } from '../../../../../../shared/native-chat/transcript/messages/native-chat-transcript-readability'
import { getExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { resolveStructuredAgentSessionOwner } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { pairedHostClientCapabilities } from '@/runtime/rpc/targets/paired-host-client-capabilities'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { readHostStructuredAgents } from '@/runtime/native-chat/agent-catalogs/host-structured-agents'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import type { ProjectLaunchContext } from '../../../../../../shared/rpc-contract/preflight/preflight-params'
import type { AppState } from '@/store/types'
import type { RuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import type { Worktree } from '../../../../../../shared/worktree/types'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import type { AgentLaunchRoutingInput } from '@/lib/agent-session/launch/routing/agent-launch-routing'
import type { NativeChatLaunchPromptDelivery } from '@/lib/agent-session/launch/prompt/native-chat-launch-prompt-delivery'
import {
  agentLaunchRouteStoreFor,
  resolveHostCapabilities,
  routeHostStatuses,
  type AgentLaunchRouteStore
} from './agent-launch-route-view'

export {
  AGENT_LAUNCH_ROUTE_STATE_KEYS,
  agentLaunchRouteStoreFor,
  buildAgentLaunchRouteView,
  hostCapabilitiesFrom,
  resolveHostCapabilities,
  routeHostStatuses,
  selectAgentLaunchRouteView,
  type AgentLaunchRouteKeysAreComplete,
  type AgentLaunchRouteStore,
  type AgentLaunchRouteView
} from './agent-launch-route-view'

export type ProspectiveWorkspaceKind = NonNullable<AgentLaunchRoutingInput['workspaceKind']>

/** A launch target may precede its workspace row; create dialogs identify the repo, runtime or host until then. */
export type ProspectiveWorkspace = {
  executionContext?: ProjectLaunchContext['executionContext']
  kind: ProspectiveWorkspaceKind
  repoId?: string
  worktreeId?: string
  /** Qualifies a listed workspace's owner; without a worktree this identifies the future host. */
  executionHostId?: string
  runtimeEnvironmentId?: string | null
}

export type AgentLaunchRouteArgs = {
  agent: TuiAgent
  /** Invocation preference; host admission can still fall back to Terminal. */
  preferredSurface?: 'chat'
  workspace: ProspectiveWorkspace
  prompt?: string
  promptDelivery?: NativeChatLaunchPromptDelivery
  tuiCustomization?: { cwd?: string | null }
}

export const worktreeLaunchWorkspace = (worktreeId: string): ProspectiveWorkspace => ({
  kind: workspaceKindForWorktreeId(worktreeId),
  worktreeId
})

function resolveExecutionHostId(store: AgentLaunchRouteStore, workspace: ProspectiveWorkspace) {
  if (workspace.worktreeId) {
    return getExecutionHostIdForWorktree(store, workspace.worktreeId)
  }
  if (workspace.runtimeEnvironmentId) {
    return toRuntimeExecutionHostId(workspace.runtimeEnvironmentId)
  }
  return workspace.executionHostId ?? LOCAL_EXECUTION_HOST_ID
}

/** A route input read against the given statuses, so a retained view stays frozen. */
export function buildRouteInputForStatuses(
  state: AppState,
  statuses: RuntimeStatuses,
  args: AgentLaunchRouteArgs
): AgentLaunchRoutingInput {
  return buildAgentLaunchRouteInput(agentLaunchRouteStoreFor(state, statuses), args)
}

function resolveProjectRuntime(
  store: AgentLaunchRouteStore,
  workspace: ProspectiveWorkspace,
  executionHostId: string
): AgentLaunchRoutingInput['projectRuntime'] {
  // Remote hosts choose their own runtime; local Windows/WSL preferences cannot override paired createSupport.
  if (executionHostId !== LOCAL_EXECUTION_HOST_ID || workspace.kind === 'floating') {
    return undefined
  }
  return workspace.worktreeId
    ? getLocalProjectExecutionRuntimeContext(store, workspace.worktreeId)
    : getLocalRepoProjectExecutionRuntimeContext(store, workspace.repoId)
}

function resolveTranscriptIsLocalReadable(
  store: AgentLaunchRouteStore,
  workspace: ProspectiveWorkspace,
  executionHostId: string
): boolean {
  if (workspace.worktreeId) {
    const connectionId = getConnectionIdFromState(store, workspace.worktreeId)
    // Only undefined ownership delegates to the repo during hydration; resolved null authorizes local ownership.
    return isNativeChatTranscriptLocalReadable(
      connectionId === undefined
        ? getRepoConnectionIdFromState(store, workspace.repoId)
        : connectionId
    )
  }
  const host = parseExecutionHostId(executionHostId)
  return host?.kind === 'ssh' ? isNativeChatTranscriptLocalReadable(host.targetId) : true
}

function hostStructuredAgentsInput(
  store: AgentLaunchRouteStore,
  executionHostId: string
): Pick<AgentLaunchRoutingInput, 'hostStructuredAgents'> {
  const agents = readHostStructuredAgents(executionHostId, routeHostStatuses(store))
  return agents ? { hostStructuredAgents: agents.map((row) => row.agent) } : {}
}

function launchOwnerStore(
  store: AgentLaunchRouteStore,
  workspace: ProspectiveWorkspace
): AgentLaunchRouteStore {
  const host = parseExecutionHostId(workspace.executionHostId)
  return workspace.worktreeId && host
    ? { ...store, activeWorktreeId: workspace.worktreeId, activeWorkspaceExecutionHostId: host.id }
    : store
}

export function resolveAgentLaunchOwner(
  store: AgentLaunchRouteStore,
  workspace: ProspectiveWorkspace
) {
  const host = parseExecutionHostId(workspace.executionHostId)
  const resolved =
    workspace.worktreeId && host
      ? getResolvedExecutionHostIdForWorktree(store, workspace.worktreeId, host.id) === host.id
      : true
  store = launchOwnerStore(store, workspace)
  const owner = !resolved
    ? null
    : workspace.worktreeId
      ? resolveStructuredAgentSessionOwner(store, workspace.worktreeId)
      : undefined
  const executionHostId = owner ?? resolveExecutionHostId(store, workspace)
  return { owner, executionHostId }
}

export function resolveAgentLaunchHost(
  store: AgentLaunchRouteStore,
  workspace: ProspectiveWorkspace
) {
  const { owner, executionHostId } = resolveAgentLaunchOwner(store, workspace)
  return {
    owner,
    executionHostId,
    hostCapabilities: owner === null ? null : resolveHostCapabilities(store, executionHostId)
  }
}

export function buildAgentLaunchRouteInput(
  store: AgentLaunchRouteStore,
  args: AgentLaunchRouteArgs
): AgentLaunchRoutingInput {
  const { agent, workspace, tuiCustomization } = args
  store = launchOwnerStore(store, workspace)
  const { executionHostId, hostCapabilities } = resolveAgentLaunchHost(store, workspace)
  return {
    agent,
    settings: store.settings,
    preferredSurface: args.preferredSurface,
    executionHostId,
    hostCapabilities,
    ...(parseExecutionHostId(executionHostId)?.kind === 'runtime'
      ? { clientCapabilities: pairedHostClientCapabilities() }
      : {}),
    workspaceKind: workspace.kind,
    projectExecutionKind: workspace.executionContext?.kind,
    projectRuntime:
      workspace.executionContext?.kind === 'host'
        ? workspace.executionContext.projectRuntime
        : resolveProjectRuntime(store, workspace, executionHostId),
    promptDelivery: args.promptDelivery,
    launchText: args.prompt,
    nativeChatTranscriptIsLocalReadable: resolveTranscriptIsLocalReadable(
      store,
      workspace,
      executionHostId
    ),
    // Only custom cwd forces a terminal; workspace-root cwd follows the same rule as host agent-launch-mode.ts.
    startsOutsideWorkspaceRoot: tuiCustomization?.cwd?.trim()
      ? requestsCwdOutsideWorkspaceRootForWorkspace({
          workspaceId: workspace.worktreeId,
          requestedCwd: tuiCustomization?.cwd,
          workspacePath: workspace.worktreeId
            ? findFirstIndexedWorktree<Worktree>(
                selectWorktreesByRepo(store) ?? {},
                workspace.worktreeId
              )?.path
            : undefined,
          resolveFolderWorkspacePath: (folderWorkspaceId) =>
            selectFolderWorkspaces(store)?.find((entry) => entry.id === folderWorkspaceId)
              ?.folderPath
        })
      : false,
    ...hostStructuredAgentsInput(store, executionHostId)
  }
}
