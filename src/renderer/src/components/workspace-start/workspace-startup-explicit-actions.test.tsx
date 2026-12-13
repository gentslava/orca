// @vitest-environment happy-dom
import type * as ParkedWatcherRegistryModule from '../terminal-pane/parking/output-watchers/terminal-parked-watcher-registry'
import { act, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useTerminalWatcherEffects } from '../terminal/workbench/use-terminal-watcher-effects'
import type { PendingWorktreeCreation } from '@/lib/workspace/creation/pending-worktree-creation'

const mocks = vi.hoisted(() => {
  const storeTabsByWorktree: Record<string, unknown[]> = {}
  const storeClosedRecords: Record<string, { worktreeId: string; closedAt: number }> = {}
  const storePendingCreations: Record<string, PendingWorktreeCreation> = {}
  return {
    gate: vi.fn(),
    resume: vi.fn(),
    authority: 'none',
    launchStatus: vi.fn((_worktreeId: string, _provider: string): string => 'idle'),
    createTab: vi.fn(),
    storeTabsByWorktree,
    storeClosedRecords,
    storePendingCreations
  }
})
vi.mock('@/store', () => {
  const getState = () => ({
    activeWorktreeId: 'wt-1',
    tabsByWorktree: mocks.storeTabsByWorktree,
    closedTerminalTabTombstonesByTabId: mocks.storeClosedRecords,
    pendingWorktreeCreations: mocks.storePendingCreations
  })
  return {
    useAppStore: Object.assign(
      (selector: (state: ReturnType<typeof getState>) => unknown) => selector(getState()),
      { getState }
    )
  }
})
vi.mock('@/lib/workspace/activation/worktree-agent-activation-gate', () => ({
  gateWorktreeAgentActivation: mocks.gate
}))
vi.mock('@/lib/agent-session/launch/structured-agent-session-launch-status', () => ({
  hasStructuredAgentLaunchInWorktree: (worktreeId: string) =>
    ['claude', 'codex', 'grok'].some((agent) => mocks.launchStatus(worktreeId, agent) !== 'idle')
}))
vi.mock('@/lib/agent-session/resume/resume-sleeping-agent-session', () => ({
  resumeSleepingAgentSessionsForWorktree: mocks.resume
}))
vi.mock('@/lib/workspace/ownership/workspace-terminal-host-authority', () => ({
  createWorkspaceTerminalHostAuthoritySelector: () => () => mocks.authority
}))
vi.mock('../terminal-pane/parking/output-watchers/terminal-parked-tab-watchers', () => ({
  syncParkedTerminalTabWatchersForWorkspaces: vi.fn()
}))

vi.mock(
  '../terminal-pane/parking/output-watchers/terminal-parked-watcher-registry',
  async (importOriginal) => ({
    ...(await importOriginal<typeof ParkedWatcherRegistryModule>()),
    pruneParkedTerminalWatchers: vi.fn(),
    terminalWatcherLiveWorkspaceIds: () => new Set(),
    disposeAllParkedTerminalWatchers: vi.fn()
  })
)

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  vi.clearAllMocks()
  mocks.authority = 'none'
  mocks.storeTabsByWorktree = {}
  mocks.storeClosedRecords = {}
  mocks.storePendingCreations = {}
})

function Watcher({ restored = true, hydrated = false, worktreeId = 'wt-1' } = {}): null {
  useTerminalWatcherEffects({
    activeWorktreeId: worktreeId,
    workspaceSessionReady: true,
    terminalStartupRestorationReady: restored,
    hydrationSucceeded: hydrated,
    workspaceSurfaceIds: [],
    workspaceSurfaceIdSet: new Set(),
    tabsByWorktree: {},
    createTab: mocks.createTab,
    reconcileWorktreeTabModel: () => ({
      renderableTabCount: 0,
      activeRenderableTabId: null
    }),
    activationDeferredMountTabIdsByWorktreeRef: { current: new Map() },
    activeTabId: null,
    activeTabIdByWorktree: {},
    activeView: 'terminal',
    activityTerminalPortals: [],
    anyMountedWorktreeHasLayout: false,
    backgroundMountRevision: 0,
    backgroundMountTabIdsByWorktreeRef: { current: new Map() },
    effectiveParkedTerminalWorktreeIds: new Set(),
    evictionExemptTerminalTabIds: new Set(),
    getEffectiveLayoutForWorktree: () => undefined,
    groupsByWorktree: {},
    measurableBackgroundWorktreeIdsRef: { current: new Set() },
    mountedWorktreeIdsRef: { current: new Set() },
    pairedRuntimeParkingEnvironmentIds: new Set(),
    pendingStartupByTabId: {},
    renderedActiveWorktreeId: worktreeId,
    startupTerminalTabHold: null,
    terminalParkingEnabled: false,
    terminalProviderSnapshotCapabilityRevision: 0,
    terminalSshParkingEnabled: false,
    terminalTitleSnapshotAuthorityEnabled: false
  })
  return null
}

describe('empty workspace entry waits for an explicit action', () => {
  it('does not start a shell after hydration, an empty host answer, or switching away and back', async () => {
    mocks.gate.mockResolvedValue('empty')
    root = createRoot(document.createElement('div'))
    await act(async () => root?.render(<Watcher hydrated />))
    await act(async () => root?.render(<Watcher hydrated worktreeId="wt-2" />))
    await act(async () => root?.render(<Watcher hydrated />))
    expect(mocks.createTab).not.toHaveBeenCalled()
    expect(mocks.gate).toHaveBeenCalledWith('wt-1')
    expect(mocks.gate).toHaveBeenCalledWith('wt-2')
  })

  it('keeps an empty project empty under StrictMode', async () => {
    mocks.gate.mockResolvedValue('empty')
    root = createRoot(document.createElement('div'))
    await act(async () =>
      root?.render(
        <StrictMode>
          <Watcher hydrated />
        </StrictMode>
      )
    )
    expect(mocks.createTab).not.toHaveBeenCalled()
  })
})
