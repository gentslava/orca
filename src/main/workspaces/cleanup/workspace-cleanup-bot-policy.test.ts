import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Repo } from '../../../shared/repository/repo-types'
import type { RuntimeWorktreePsSummary } from '../../../shared/worktree/catalog/runtime-worktree-contracts'
import {
  getDefaultWorkspaceCleanupRules,
  mergeWorkspaceCleanupRulesInput,
  normalizeRepoWorkspaceCleanupPolicy,
  normalizeWorkspaceCleanupRules
} from '../../../shared/workspace-cleanup/workspace-cleanup-policy'
import {
  evaluateWorkspaceCleanup,
  WORKSPACE_CLEANUP_RULE_GRACE_MS
} from '../../../shared/workspace-cleanup/workspace-cleanup-evaluation'
import { partialRuntimeStore } from '../../runtime/construction/test-context/runtime-store-partial-fixture'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { WorkspaceCleanupRunner } from './workspace-cleanup-runner'
import { readWorkspaceCleanupRunHistory } from './workspace-cleanup-run-history'

const NOW = 1_800_000_000_000
const OLD_ACTIVITY = NOW - WORKSPACE_CLEANUP_RULE_GRACE_MS - 60_000
const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  tempDirs.push(dir)
  return dir
}

function makeSummary(args: {
  worktreeId: string
  repoId: string
  path: string
  branch: string
}): RuntimeWorktreePsSummary {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture stub provides the subset of fields exercised by this test.
  return {
    workspaceKind: 'git',
    worktreeId: args.worktreeId,
    repoId: args.repoId,
    path: args.path,
    displayName: 'bot-wt',
    branch: args.branch,
    isMainWorktree: false,
    isPinned: false,
    isActive: false,
    isArchived: false,
    createdAt: OLD_ACTIVITY - 60_000,
    lastActivityAt: OLD_ACTIVITY,
    unverifiableTerminalCount: 0,
    agents: []
  } as unknown as RuntimeWorktreePsSummary
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('bot worktree auto-cleanup policy defaults and opt-out preservation', () => {
  it('enables botWorkspaces by default while keeping all human/general cleanup rules OFF', () => {
    const defaults = getDefaultWorkspaceCleanupRules()
    expect(defaults.botWorkspaces.enabled).toBe(true)
    expect(defaults.merged.enabled).toBe(false)
    expect(defaults.unchanged.enabled).toBe(false)
    expect(defaults.inactive).toEqual({
      enabled: false,
      afterDays: 30,
      action: 'archive',
      discardLocalChanges: false
    })
    expect(defaults.automationRuns.enabled).toBe(false)
    expect(defaults.orchestrationWorkers.enabled).toBe(false)
    expect(defaults.keepWhen).toBe('any-local-files')
    expect(defaults.includeHiddenExternalWorktrees).toBe(false)
  })

  it('preserves external cleanup opt-in across old client writes and supports turning it off', () => {
    const enabled = normalizeWorkspaceCleanupRules({ includeHiddenExternalWorktrees: true })
    expect(mergeWorkspaceCleanupRulesInput(enabled, {}).includeHiddenExternalWorktrees).toBe(true)
    expect(
      mergeWorkspaceCleanupRulesInput(enabled, { includeHiddenExternalWorktrees: false })
        .includeHiddenExternalWorktrees
    ).toBe(false)
  })

  it('preserves explicit botWorkspaces opt-out across normalization and 5-rule paired-client writes', () => {
    const optedOut = normalizeWorkspaceCleanupRules({ botWorkspaces: { enabled: false } })
    expect(optedOut.botWorkspaces.enabled).toBe(false)

    const legacyWrite = {
      merged: { enabled: true },
      unchanged: { enabled: false, afterDays: 1 },
      inactive: { enabled: false, afterDays: 30, action: 'archive' as const },
      automationRuns: { enabled: false },
      orchestrationWorkers: { enabled: false },
      keepWhen: 'any-local-files' as const
    }
    const mergedGlobal = mergeWorkspaceCleanupRulesInput(optedOut, legacyWrite)
    expect(mergedGlobal.botWorkspaces.enabled).toBe(false)
    expect(mergedGlobal.merged.enabled).toBe(true)

    const mergedRepo = normalizeRepoWorkspaceCleanupPolicy(
      { mode: 'custom', rules: legacyWrite },
      { mode: 'custom', rules: optedOut }
    )
    expect(mergedRepo).toEqual({
      mode: 'custom',
      rules: {
        ...legacyWrite,
        inactive: { ...legacyWrite.inactive, action: 'archive', discardLocalChanges: false },
        botWorkspaces: { enabled: false },
        includeHiddenExternalWorktrees: false
      }
    })

    // Older 5-rule client switching from inherited global opt-out or from 'off' must NOT silently re-enable botWorkspaces.
    const fromGlobalOptOut = normalizeRepoWorkspaceCleanupPolicy(
      { mode: 'custom', rules: legacyWrite },
      undefined,
      optedOut
    )
    expect(fromGlobalOptOut).toEqual({
      mode: 'custom',
      rules: {
        ...legacyWrite,
        inactive: { ...legacyWrite.inactive, action: 'archive', discardLocalChanges: false },
        botWorkspaces: { enabled: false },
        includeHiddenExternalWorktrees: false
      }
    })
    const fromOff = normalizeRepoWorkspaceCleanupPolicy(
      { mode: 'custom', rules: legacyWrite },
      { mode: 'off' },
      getDefaultWorkspaceCleanupRules()
    )
    expect(fromOff).toEqual({
      mode: 'custom',
      rules: {
        ...legacyWrite,
        inactive: { ...legacyWrite.inactive, action: 'archive', discardLocalChanges: false },
        botWorkspaces: { enabled: false },
        includeHiddenExternalWorktrees: false
      }
    })
  })

  it('allows ignored files and named-branch unpushed commits for botWorkspaces while keeping human rules protected', () => {
    const policy = {
      source: 'global' as const,
      rules: {
        ...getDefaultWorkspaceCleanupRules(),
        merged: { enabled: true },
        keepWhen: 'any-local-files' as const
      },
      inactiveActionSupported: true
    }
    const base = {
      lastActivityAt: OLD_ACTIVITY,
      git: { clean: true, upstreamAhead: 1, upstreamBehind: 0, checkedAt: NOW }
    }
    const check = (
      reasons: ('bot-workspace' | 'merged')[],
      blockers: ('ignored-files' | 'unpushed-commits')[]
    ) => evaluateWorkspaceCleanup({ ...base, reasons, blockers }, policy, NOW)
    expect(check(['bot-workspace'], ['unpushed-commits', 'ignored-files'])).toEqual({
      action: 'delete',
      reason: 'bot-workspace'
    })
    expect(check(['merged'], ['ignored-files'])).toEqual({
      action: 'keep',
      cause: 'ignored-files',
      reason: 'merged'
    })
    expect(check(['merged'], ['unpushed-commits'])).toEqual({
      action: 'keep',
      cause: 'unpushed-commits',
      reason: 'merged'
    })
  })

  it('suppresses empty scheduled run-history writes and PR backfills on human-only hosts under defaults', async () => {
    const historyDir = makeTempDir('orca-cleanup-history-')
    const repo: Repo = {
      id: 'repo-human',
      path: historyDir,
      displayName: 'human-app',
      badgeColor: '#000',
      addedAt: 0
    }
    const humanSummary = makeSummary({
      worktreeId: 'repo-human::/tmp/human-wt',
      repoId: repo.id,
      path: '/tmp/human-wt',
      branch: 'refs/heads/feat/human'
    })
    const pinnedHumanSummary = {
      ...makeSummary({
        worktreeId: 'repo-human::/tmp/human-pinned',
        repoId: repo.id,
        path: '/tmp/human-pinned',
        branch: 'refs/heads/feat/pinned'
      }),
      isPinned: true
    }
    const backfillSpy = vi.fn(async () => ({ worktrees: [], repos: [] }))
    const notifySpy = vi.fn()
    const store = partialRuntimeStore({
      getRepos: () => [repo],
      getSettings: () => ({ workspaceCleanupPolicy: getDefaultWorkspaceCleanupRules() }),
      getGitHubCache: () => ({ pr: {}, issue: {} })
    })
    const runner = new WorkspaceCleanupRunner({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture stub provides the subset of fields exercised by this test.
      runtime: {
        onClientEvent: () => () => {},
        getWorktreePs: async () => ({
          truncated: false,
          worktrees: [humanSummary, pinnedHumanSummary]
        }),
        getExistingOrchestrationDb: () => null,
        listHostPRCacheWorktrees: backfillSpy,
        getRepoPRForBranch: vi.fn(),
        notifyWorkspaceCleanupRunFinished: notifySpy
      } as unknown as OrcaRuntimeService,
      store,
      historyDirectory: historyDir
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture stub provides the subset of fields exercised by this test.
    await (runner as unknown as { execute: (trigger: 'startup') => Promise<unknown> }).execute(
      'startup'
    )
    expect(backfillSpy).not.toHaveBeenCalled()
    expect(notifySpy).not.toHaveBeenCalled()
    expect(await readWorkspaceCleanupRunHistory(historyDir)).toEqual([])
  })
})
