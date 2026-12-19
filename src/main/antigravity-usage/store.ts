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
import { getUsageRangeCutoff } from '../usage/reporting/range-query/usage-calendar-range'
import {
  scanAntigravityUsageViaWorker,
  splitUsageCacheFileViaWorker
} from '../usage/scan-worker/usage-scan-worker-spawn'
import {
  getAntigravityReportDay,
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

type ScanResult = Awaited<ReturnType<typeof scanAntigravityUsageViaWorker>>

export class AntigravityUsageStore extends UsageProviderStoreLifecycle<
  'processedFiles',
  AntigravityUsagePersistedState,
  'hasAnyAntigravityData'
> {
  constructor(host: UsageStoreHost) {
    super(host, {
      logTag: '[antigravity-usage]',
      resolveCacheFile: () => join(host.userDataPath, 'orca-antigravity-usage.json'),
      createDefaultState: getDefaultAntigravityUsageState,
      normalizeState: normalizeAntigravityUsageState,
      sourceKey: 'processedFiles',
      dataPresenceKey: 'hasAnyAntigravityData',
      readCatalog: (force) => this.readCatalog(force),
      forceRereadsSources: true,
      publishesScanPreview: true,
      scan: async (worktrees, sourceCache, signal, force) => {
        // Only a successful scan restores freshness, even when a forced refresh fails.
        this.state.worktreeFingerprint = null
        const result = await this.scanSources(signal, force, async (wsl) => {
          const pass = await scanAntigravityUsageViaWorker({
            operation: 'scan',
            providerId: 'antigravity',
            worktrees,
            sourceCache,
            userData: host.userDataPath,
            force,
            signal,
            wsl
          })
          signal.throwIfAborted()
          return this.trackFailedDistros(wsl, pass)
        })
        signal.throwIfAborted()
        if (result.incomplete || result.wslReadFailed) {
          this.keepPartial(result)
          throw new Error(
            result.wslReadFailed
              ? 'Could not read all Antigravity usage in WSL. Refresh to retry.'
              : 'Could not read all Antigravity usage. Refresh to retry.'
          )
        }
        return { ...result, applyMetadata: () => this.applyMetadata(result) }
      },
      splitCacheFile: splitUsageCacheFileViaWorker
    })
  }

  private async readCatalog(force: boolean) {
    const report = this.state.sessions
    try {
      const catalog = await this.host.readCatalog()
      if (this.state.reportTimeZone !== Intl.DateTimeFormat().resolvedOptions().timeZone) {
        this.state.worktreeFingerprint = null
      }
      return catalog
    } catch (error) {
      // Catalog reads precede scan admission. A late failure must not invalidate a newer report.
      if (force && this.state.sessions === report && this.state.worktreeFingerprint !== null) {
        this.state.worktreeFingerprint = null
        await this.writeToDisk().catch(() => {})
      }
      throw error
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
            historyToday: getAntigravityReportDay(new Date(), this.state.reportTimeZone),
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
    return buildTokenUsageDailyPoints(this.getFilteredDaily(scope, this.inRange(range)))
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
    return buildTokenUsageRecentSessions(
      this.getFilteredSessions(scope, this.inRange(range)),
      limit
    )
  }

  private applyMetadata(result: ScanResult) {
    this.state.scanState.coverage = result.coverage
    this.state.reportTimeZone = result.reportTimeZone
  }

  private keepPartial(result: ScanResult) {
    if (this.state.scanState.lastScanCompletedAt !== null) {
      return
    }
    this.applyMetadata(result)
    this.state.sessions = result.sessions
    this.state.dailyAggregates = result.dailyAggregates
  }

  private trackFailedDistros(wsl: AntigravityWslSources, result: ScanResult): ScanResult {
    // A cold read failure can leave no source cache entry to retry.
    const failed = new Set(this.state.failedWslDistros)
    for (const distro of wsl.unregisteredDistros ?? []) {
      failed.delete(distro)
    }
    for (const home of wsl.geminiHomes) {
      const path = parseWslUncPath(home)
      if (path) {
        failed.delete(path.distro.toLowerCase())
      }
    }
    for (const distro of result.failedWslDistros) {
      failed.add(distro.toLowerCase())
    }
    this.state.failedWslDistros = [...failed]
    return failed.size ? { ...result, wslReadFailed: true } : result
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
    const wsl = await host.antigravityWslSources(
      { waitForReady: false, force, retryDistros: this.state.failedWslDistros },
      signal
    )
    signal.throwIfAborted()
    const pending = wsl.readers.filter((reader) => reader.pending)
    if (wsl.confirmed && !pending.length) {
      return scan(wsl)
    }
    const waiting = new Set(pending.map((reader) => reader.distro.toLowerCase()))
    const available = await scan({
      ...wsl,
      geminiHomes: wsl.geminiHomes.filter(
        (home) => !waiting.has(parseWslUncPath(home)?.distro.toLowerCase() ?? '')
      ),
      readers: wsl.readers.filter((reader) => !reader.pending)
    })
    signal.throwIfAborted()
    this.keepPartial(available)
    this.publishScanPreview(signal)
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

  private inRange(range: AntigravityUsageRange) {
    if (range === 'all') {
      return () => true
    }
    const today = getAntigravityReportDay(new Date(), this.state.reportTimeZone)
    const cutoff = getUsageRangeCutoff(range, new Date(`${today}T12:00:00`))
    return (day: string) => (!cutoff || day >= cutoff) && day <= today
  }

  private filtered(scope: AntigravityUsageScope, range: AntigravityUsageRange) {
    const includes = this.inRange(range)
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
