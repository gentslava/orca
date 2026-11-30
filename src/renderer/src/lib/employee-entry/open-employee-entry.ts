import { LAST_EMPLOYEE_ENVIRONMENT_KEY } from './employee-entry-receipt'
import {
  getRepoExecutionHostId,
  toRuntimeExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { hostSnapshotAffirmsAgentSessions } from '../../../../shared/remote-runtime/session-graph/host-session-snapshot-authority'
import type { RuntimeMobileSessionTabsResult } from '../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { lastVerifiedRuntimeStatus } from '../../../../shared/remote-runtime/host-status/runtime-host-status'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { getRepoIdFromWorktreeId } from '../../../../shared/worktree/id'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { useAppStore } from '@/store'
import { readRuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import { relearnHostStructuredAgents } from '@/runtime/native-chat/agent-catalogs/host-structured-agents'
import { readStructuredChatHostPermissionVerdict } from '@/runtime/native-chat/host-capabilities/structured-chat-host-permission'
import { StructuredAgentSessionCreateRefusalError } from '../agent-session/launch/structured-agent-session-launch-errors'
import { openExistingStructuredSession } from '../agent-session/open/open-existing-structured-session'
import { revealStructuredSession } from '../agent-session/open/structured-session-restore'
import {
  activateStructuredAgentSessionById,
  findStructuredAgentSessionTab
} from '../agent-session/structured-agent-session-tab-activation'
import { readPairedChatTab } from '@/runtime/web-session-tabs-sync/inventory/paired-chat-tab-reply'
import { launchAgentInNewTabWithOutcome } from '../agent-session/launch/new-tab/launch-agent-in-new-tab'
import { captureAgentTabLaunchContext } from '../agent-session/launch/pane/agent-tab-launch-context'
import { activateAndRevealWorkspaceWithOutcome } from '../workspace/activation/worktree-activation'
import { findFolderWorkspaceOwner } from '../workspace/ownership/folder-workspace-runtime-owner'
import {
  createEmployeeEntryAdmission,
  type EmployeeEntryIdentity,
  type EmployeeEntryOpenResult,
  type ReadyEmployeeEntry
} from './employee-entry-admission'

export type { EmployeeEntryOpenResult, EmployeeEntryReadResult } from './employee-entry-admission'

export { readEmployeeEntry } from './employee-entry-host'
import { captureEmployeeHost, readEmployeeEntry } from './employee-entry-host'

const READ_TIMEOUT_MS = 15_000

async function prepare(
  environmentId: string,
  entry: ReadyEmployeeEntry,
  create: boolean
): Promise<EmployeeEntryIdentity> {
  if (create) {
    const connected = await window.api.runtimeEnvironments.connect({
      selector: environmentId,
      timeoutMs: READ_TIMEOUT_MS
    })
    if (!connected.ok) {
      throw new Error('employee-host-unreachable')
    }
    await useAppStore.getState().readRuntimeHostStatusSnapshots()
  }
  const host = captureEmployeeHost(environmentId)
  const currentEntry = await readEmployeeEntry(environmentId)
  if (
    currentEntry.kind !== 'ready' ||
    currentEntry.entry.workspaceId !== entry.workspaceId ||
    currentEntry.entry.agent !== entry.agent
  ) {
    throw new Error('employee-assignment-changed')
  }
  const executionHostId = toRuntimeExecutionHostId(environmentId)
  const store = useAppStore.getState()
  const repos = await store.fetchRuntimeEnvironmentRepos(environmentId)
  if (!host.current()) {
    throw new Error('employee-host-changed')
  }
  const scope = parseWorkspaceKey(entry.workspaceId)
  if (scope?.type === 'folder') {
    await store.fetchFolderWorkspaces({ runtimeEnvironmentId: environmentId })
    if (
      !findFolderWorkspaceOwner(useAppStore.getState(), scope.folderWorkspaceId, executionHostId)
    ) {
      throw new Error('employee-workspace-missing')
    }
  } else {
    const repo = repos.find(
      (row) =>
        row.id === getRepoIdFromWorktreeId(entry.workspaceId) &&
        getRepoExecutionHostId(row) === executionHostId
    )
    if (!repo) {
      throw new Error('employee-project-missing')
    }
    await useAppStore.getState().fetchWorktrees(repo.id, { executionHostId })
    if (!useAppStore.getState().getKnownWorktreeById(entry.workspaceId, executionHostId)) {
      throw new Error('employee-workspace-missing')
    }
  }
  if (!host.current()) {
    throw new Error('employee-host-changed')
  }
  return host
}

function revealWorkspace(entry: ReadyEmployeeEntry, host: EmployeeEntryIdentity): boolean {
  return (
    host.current() &&
    'opened' in
      activateAndRevealWorkspaceWithOutcome(entry.workspaceId, {
        executionHostId: toRuntimeExecutionHostId(host.environmentId),
        providesInitialSurface: true,
        sidebarRevealBehavior: 'auto'
      })
  )
}

const admitEmployeeEntry = createEmployeeEntryAdmission({
  read: readEmployeeEntry,
  prepare,
  storage: () => localStorage,
  delay: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  inventory: async (entry, host) => {
    const snapshot = await callRuntimeRpc<RuntimeMobileSessionTabsResult>(
      { kind: 'environment', environmentId: host.environmentId },
      'session.tabs.list',
      { worktree: toRuntimeWorktreeSelector(entry.workspaceId) },
      {
        timeoutMs: READ_TIMEOUT_MS,
        background: true,
        wake: false,
        expectedEnvironmentPairingRevision: host.pairingRevision,
        expectedEnvironmentRuntimeId: host.runtimeId
      }
    )
    if (
      !host.current() ||
      snapshot?.worktree !== entry.workspaceId ||
      !Array.isArray(snapshot.tabs)
    ) {
      throw new Error('employee-inventory-unavailable')
    }
    const sessions = snapshot.tabs
      .filter((tab) => tab.type === 'agent-session' && tab.agent === entry.agent)
      .sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.id.localeCompare(b.id))
      .flatMap((tab) =>
        tab.type === 'agent-session' &&
        typeof tab.sessionId === 'string' &&
        tab.sessionId.length > 0
          ? [tab.sessionId]
          : []
      )
    return { authoritative: hostSnapshotAffirmsAgentSessions(snapshot), sessions }
  },
  restore: async (entry, host, sessionId) => {
    if (!revealWorkspace(entry, host)) {
      return 'unavailable'
    }
    const target = { kind: 'environment' as const, environmentId: host.environmentId }
    const signal = AbortSignal.timeout(READ_TIMEOUT_MS)
    const result = await openExistingStructuredSession(
      { workspaceId: entry.workspaceId, sessionId },
      {
        target,
        present: () => {},
        deps: {
          current: host.current,
          signal,
          activate: (args) => host.current() && activateStructuredAgentSessionById(args),
          tabs: (args, owner) => {
            if (!host.current()) {
              return []
            }
            const tab = findStructuredAgentSessionTab(
              useAppStore.getState().unifiedTabsByWorktree,
              {
                workspaceId: args.worktreeId,
                sessionId: args.sessionId,
                target: owner
              }
            )
            return tab
              ? [{ id: tab.id, sessionId: tab.entityId, agent: tab.agentSessionAgent }]
              : []
          },
          refresh: (args) =>
            readPairedChatTab({
              ...args,
              environmentId: host.environmentId,
              timeoutMs: READ_TIMEOUT_MS,
              signal,
              current: host.current
            }),
          reveal: (args) =>
            revealStructuredSession({
              ...args,
              signal,
              beforeSend: () => {
                if (!host.current()) {
                  throw new Error('employee-host-changed')
                }
              }
            })
        }
      }
    )
    return result === 'activated' ? 'opened' : result === 'gone' ? 'gone' : 'unavailable'
  },
  launch: async (entry, host) => {
    const executionHostId = toRuntimeExecutionHostId(host.environmentId)
    const permission = await readStructuredChatHostPermissionVerdict(
      { kind: 'environment', environmentId: host.environmentId },
      entry.agent
    )
    if (!host.current()) {
      throw new Error('employee-host-changed')
    }
    if (permission.kind !== 'allowed') {
      return {
        kind: 'failed',
        error: new StructuredAgentSessionCreateRefusalError('employee-permission-not-admitted')
      }
    }
    const statuses = readRuntimeStatuses()
    await relearnHostStructuredAgents(
      executionHostId,
      lastVerifiedRuntimeStatus(statuses.get(host.environmentId))?.capabilities,
      statuses
    )
    if (!host.current()) {
      throw new Error('employee-host-changed')
    }
    const launched = launchAgentInNewTabWithOutcome({
      requestId: createNonSecureContextUuid(),
      ...captureAgentTabLaunchContext(entry.workspaceId),
      worktreeId: entry.workspaceId,
      agent: entry.agent,
      requestedSurface: 'chat',
      workspaceExecutionHostId: executionHostId,
      selectedExecutionHostId: executionHostId,
      launchSource: 'onboarding',
      beforeSurfaceOpen: () => revealWorkspace(entry, host),
      onStructuredHostDeclined: () => ({ opened: false })
    })
    return launched && !('refused' in launched) && launched.structuredSettlement
      ? launched.structuredSettlement
      : { kind: 'failed', error: new Error('employee-native-chat-unavailable') }
  }
})

export function openEmployeeEntry(
  environmentId: string,
  options: { create?: boolean } = {}
): Promise<EmployeeEntryOpenResult> {
  // Windows share receipts, so admission also shares a lock across renderer processes.
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks
      .request(
        `orca:employeeEntry:${environmentId}`,
        { signal: AbortSignal.timeout(READ_TIMEOUT_MS) },
        () => admitEmployeeEntry(environmentId, options)
      )
      .catch((): EmployeeEntryOpenResult => ({
        kind: 'failed',
        reason: 'employee-admission-unavailable'
      }))
  }
  return options.create === false
    ? admitEmployeeEntry(environmentId, options)
    : Promise.resolve({ kind: 'failed', reason: 'employee-admission-lock-unavailable' })
}

export function readLastEmployeeEnvironmentId(): string | null {
  try {
    const value = localStorage.getItem(LAST_EMPLOYEE_ENVIRONMENT_KEY)
    return value && value.length <= 256 && /^[a-zA-Z0-9_-]+$/.test(value) ? value : null
  } catch {
    return null
  }
}
