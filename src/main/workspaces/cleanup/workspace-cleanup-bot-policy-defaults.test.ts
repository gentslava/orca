import { describe, expect, it } from 'vitest'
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

const NOW = 1_800_000_000_000
const OLD_ACTIVITY = NOW - WORKSPACE_CLEANUP_RULE_GRACE_MS - 60_000

describe('bot worktree auto-cleanup policy defaults and opt-out preservation', () => {
  it('enables botWorkspaces by default while keeping all human/general cleanup rules OFF', () => {
    const defaults = getDefaultWorkspaceCleanupRules()
    expect(defaults.botWorkspaces.enabled).toBe(true)
    expect(defaults.merged.enabled).toBe(false)
    expect(defaults.unchanged.enabled).toBe(false)
    expect(defaults.inactive).toEqual({ enabled: false, afterDays: 30, action: 'delete' })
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
        inactive: { ...legacyWrite.inactive, action: 'delete' },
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
        inactive: { ...legacyWrite.inactive, action: 'delete' },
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
        inactive: { ...legacyWrite.inactive, action: 'delete' },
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
})
