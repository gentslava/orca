import { projectEventUsageHistory } from '../usage/usage-history-projection'
import { join } from 'node:path'
import type {
  AntigravityUsageBreakdownKind,
  AntigravityUsageBreakdownRow,
  AntigravityUsageDailyPoint,
  AntigravityUsageRange,
  AntigravityUsageScope,
  AntigravityUsageSessionRow,
  AntigravityUsageSnapshot,
  AntigravityUsageSummary
} from '../../shared/agent-usage/analytics/antigravity-usage-types'
import { parseWslUncPath } from '../../shared/file-access/wsl-paths'
import type { AntigravityWslSources, UsageStoreHost } from '../usage/usage-store-host'
import { UsageProviderStoreLifecycle } from '../usage/provider-lifecycle/usage-provider-store-lifecycle'
import { combineSessions } from './aggregation'
import {
  formatLocalDay,
  getUsageRangeCutoff
} from '../usage/reporting/range-query/usage-calendar-range'
import {
  scanAntigravityUsageViaWorker,
  splitUsageCacheFileViaWorker
} from '../usage/scan-worker/usage-scan-worker-spawn'
import {
  getDefaultAntigravityUsageState,
  normalizeAntigravityUsageState
} from './persisted-state-normalization'
import {
  buildTokenUsageBreakdownRows,
  buildTokenUsageDailyPoints,
  buildTokenUsageRecentSessions,
  buildTokenUsageSummary
} from '../usage/rollups/token-usage-projections'
import type { AntigravityUsagePersistedState } from './types'

function inRange(range: AntigravityUsageRange) {
  const now = new Date()
  const cutoff = getUsageRangeCutoff(range, now)
  const today = formatLocalDay(now)
  return (day: string) => !cutoff || (day >= cutoff && day <= today)
}

type ScanResult = Awaited<ReturnType<typeof scanAntigravityUsageViaWorker>>

export class AntigravityUsageStore extends UsageProviderStoreLifecycle<
  'processedFiles',
  AntigravityUsagePersistedState,
  'hasAnyAntigravityData'
> {
  private readonly partialSnapshotListeners = new Map<() => void, boolean>()

  constructor(host: UsageStoreHost) {
    super(host, {
      logTag: '[antigravity-usage]',
      resolveCacheFile: () => join(host.userDataPath, 'orca-antigravity-usage.json'),
      createDefaultState: getDefaultAntigravityUsageState,
      normalizeState: normalizeAntigravityUsageState,
      sourceKey: 'processedFiles',
      dataPresenceKey: 'hasAnyAntigravityData',
      forceRereadsSources: true,
      publishesScanPreview: true,
      scan: async (worktrees, sourceCache, signal, force) => {
        // Only a successful scan restores freshness, even when a forced refresh fails.
        this.state.worktreeFingerprint = null
        const result = await this.scanSources(signal, force, (wsl) =>
          scanAntigravityUsageViaWorker({
            operation: 'scan',
            providerId: 'antigravity',
            worktrees,
            sourceCache,
            userData: host.userDataPath,
            force,
            signal,
            wsl
          })
        )
        signal.throwIfAborted()
        if (result.incomplete || result.wslReadFailed) {
          this.keepPartial(result)
          throw new Error(
            result.wslReadFailed
              ? 'Could not read all Antigravity usage in WSL. Refresh to retry.'
              : 'Could not read all Antigravity usage. Refresh to retry.'
          )
        }
        this.state.scanState.coverage = result.coverage
        return result
      },
      splitCacheFile: splitUsageCacheFileViaWorker
    })
  }

  override async refresh(force = false) {
    if (force) {
      await this.ensureLoaded()
    }
    const report = this.state.sessions
    const partial = Promise.withResolvers<void>()
    this.partialSnapshotListeners.set(partial.resolve, force)
    try {
      // The first refresh can publish local totals while the same scan continues in WSL.
      await Promise.race([super.refresh(force), partial.promise])
      return this.getScanState()
    } catch (error) {
      // Catalog reads precede scan admission. A late failure must not invalidate a newer report.
      if (force && this.state.sessions === report && this.state.worktreeFingerprint !== null) {
        this.state.worktreeFingerprint = null
        await this.writeToDisk().catch(() => {})
      }
      throw error
    } finally {
      this.partialSnapshotListeners.delete(partial.resolve)
    }
  }

  getSnapshot(
    scope: AntigravityUsageScope,
    range: AntigravityUsageRange,
    recentSessionLimit = 10,
    includeHistory = false
  ): AntigravityUsageSnapshot {
    const rows = this.filtered(scope, range)
    const { daily, sessions } = rows
    return {
      scanState: this.getScanState(),
      ...(includeHistory
        ? {
            historyToday: formatLocalDay(new Date()),
            history: projectEventUsageHistory('antigravity', daily)
          }
        : {}),
      summary: this.buildSummary(scope, range, rows),
      daily: buildTokenUsageDailyPoints(daily),
      modelBreakdown: buildTokenUsageBreakdownRows('model', scope, daily, sessions),
      projectBreakdown: buildTokenUsageBreakdownRows('project', scope, daily, sessions),
      recentSessions: buildTokenUsageRecentSessions(sessions, recentSessionLimit)
    }
  }

  async getSummary(
    scope: AntigravityUsageScope,
    range: AntigravityUsageRange
  ): Promise<AntigravityUsageSummary> {
    await this.refresh(false)
    return this.buildSummary(scope, range)
  }

  async getDaily(
    scope: AntigravityUsageScope,
    range: AntigravityUsageRange
  ): Promise<AntigravityUsageDailyPoint[]> {
    await this.refresh(false)
    return buildTokenUsageDailyPoints(this.getFilteredDaily(scope, inRange(range)))
  }

  async getBreakdown(
    scope: AntigravityUsageScope,
    range: AntigravityUsageRange,
    kind: AntigravityUsageBreakdownKind
  ): Promise<AntigravityUsageBreakdownRow[]> {
    await this.refresh(false)
    const { daily, sessions } = this.filtered(scope, range)
    return buildTokenUsageBreakdownRows(kind, scope, daily, sessions)
  }

  async getRecentSessions(
    scope: AntigravityUsageScope,
    range: AntigravityUsageRange,
    limit = 10
  ): Promise<AntigravityUsageSessionRow[]> {
    await this.refresh(false)
    return buildTokenUsageRecentSessions(this.getFilteredSessions(scope, inRange(range)), limit)
  }

  private keepPartial(result: ScanResult) {
    if (this.state.scanState.lastScanCompletedAt !== null) {
      return
    }
    this.state.scanState.coverage = result.coverage
    this.state.sessions = result.sessions
    this.state.dailyAggregates = result.dailyAggregates
  }

  private async scanSources(
    signal: AbortSignal,
    force: boolean,
    scan: (wsl: AntigravityWslSources) => Promise<ScanResult>
  ) {
    const { host } = this
    if (!host.antigravityWslSources) {
      const result = await scan({
        confirmed: process.platform !== 'win32',
        geminiHomes: [],
        readers: []
      })
      return process.platform === 'win32' ? { ...result, wslReadFailed: true } : result
    }
    const wsl = await host.antigravityWslSources({ waitForReady: false, force }, signal)
    signal.throwIfAborted()
    const pending = wsl.readers.filter((reader) => reader.pending)
    if (wsl.confirmed && !pending.length) {
      return scan(wsl)
    }
    const waiting = new Set(pending.map((reader) => reader.distro.toLowerCase()))
    const available = await scan({
      confirmed: wsl.confirmed,
      geminiHomes: wsl.geminiHomes.filter(
        (home) => !waiting.has(parseWslUncPath(home)?.distro.toLowerCase() ?? '')
      ),
      readers: wsl.readers.filter((reader) => !reader.pending)
    })
    signal.throwIfAborted()
    this.keepPartial(available)
    for (const [publish, requiresForce] of this.partialSnapshotListeners) {
      if (!requiresForce || force) {
        publish()
      }
    }
    const ready = await host.antigravityWslSources({ waitForReady: true, force }, signal)
    signal.throwIfAborted()
    if (!ready.confirmed) {
      throw new Error('Could not confirm running WSL distributions. Refresh to retry.')
    }
    // A pending distro can disappear between discovery and reader setup.
    for (const home of ready.geminiHomes) {
      waiting.delete(parseWslUncPath(home)?.distro.toLowerCase() ?? '')
    }
    if (!ready.geminiHomes.length) {
      return waiting.size ? { ...available, wslReadFailed: true } : available
    }
    const fallback = new Map(
      pending
        .filter((reader) => reader.executable)
        .map((reader) => [reader.distro.toLowerCase(), reader])
    )
    const result = await scan({
      ...ready,
      readers: ready.readers.map((reader) =>
        reader.executable ? reader : (fallback.get(reader.distro.toLowerCase()) ?? reader)
      )
    })
    return waiting.size ? { ...result, wslReadFailed: true } : result
  }

  private buildSummary(
    scope: AntigravityUsageScope,
    range: AntigravityUsageRange,
    { daily, sessions } = this.filtered(scope, range)
  ): AntigravityUsageSummary {
    return {
      ...buildTokenUsageSummary(scope, range, daily, sessions, 'key'),
      reasoningIncomplete: daily.some((row) => row.reasoningIncomplete),
      hasAnyAntigravityData: daily.length > 0 || sessions.length > 0
    }
  }

  private filtered(scope: AntigravityUsageScope, range: AntigravityUsageRange) {
    const includes = inRange(range)
    return {
      daily: this.getFilteredDaily(scope, includes),
      sessions: this.getFilteredSessions(scope, includes)
    }
  }

  private getFilteredDaily(scope: AntigravityUsageScope, includes: (day: string) => boolean) {
    return this.state.dailyAggregates.filter(
      (row) => includes(row.day) && (scope === 'all' || row.worktreeId !== null)
    )
  }

  private getFilteredSessions(scope: AntigravityUsageScope, includes: (day: string) => boolean) {
    return combineSessions(
      this.state.sessions.filter(
        (row) => includes(row.day) && (scope === 'all' || row.primaryWorktreeId !== null)
      )
    )
  }
}
