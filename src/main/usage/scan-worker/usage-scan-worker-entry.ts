import { configureOpenCodeWslReaders } from '../../ai-vault/scanners/opencode/reader-transport/session-scanner-opencode-wsl-client'
import { scanAntigravityUsage, type CachedConversation } from '../antigravity-usage/scanner'
import { conversationRoots } from '../antigravity-usage/conversation-sources'
import { parentPort } from 'node:worker_threads'
import { readClaudeReusedChatWindowUsage } from '../../claude-usage/claude-reused-chat-window-usage'
import { scanClaudeUsageFiles } from '../../claude-usage/scanner'
import { scanCodexUsageFiles } from '../../codex-usage/scanner'
import { scanOpenCodeUsageDatabases } from '../../opencode-usage/scanner'
import { scanMuseUsageFiles } from '../../muse-usage/scanner'
import { normalizeMuseUsagePersistedFiles } from '../../muse-usage/persisted-file-normalization'
import { normalizeOpenCodeUsagePersistedDatabases } from '../../opencode-usage/persisted-database-normalization'
import {
  readClaudeUsageSourceCache,
  splitClaudeUsageCacheFile,
  persistClaudeUsageSourceCache,
  writeClaudeUsageSourceCache
} from '../../claude-usage/persisted-source-cache'
import type { CodexUsagePersistedFile } from '../../codex-usage/types'
import type { OpenCodeUsagePersistedDatabase } from '../../opencode-usage/types'
import type { MuseUsagePersistedFile } from '../../muse-usage/types'
import type {
  UsageScanWorkerCommand,
  UsageScanWorkerProgress,
  UsageScanWorkerRequest,
  UsageScanWorkerResponse,
  UsageScanWorkerScanBody,
  UsageScanWorkerValue
} from './usage-scan-worker-protocol'
import {
  canKeepUsageSourceCache,
  loadUsageSourceCache,
  readUsageSourceCache,
  readUsageSourceCacheForScan,
  splitUsageCacheFile,
  writeUsageSourceCache,
  type UsageSourceCacheRef
} from '../cache/usage-source-cache-file'
import { getUsageTimeZoneKey } from '../reporting/range-query/usage-calendar-range'
import { installWorkerSendLedger } from '../../worker-threads/worker-send-ledger'
import { errorMessage } from '#shared/errors/error-message'

installWorkerSendLedger('orca-usage-scan')

// #20940: serial history/SQLite scans stay off main; imports must remain Electron-free (plain-node-entry-guard).
// OpenCode WSL overrides can fork a transcript sidecar. Worker teardown only closes IPC; the sidecar exits on disconnect. Future children need explicit ownership if disconnect does not stop them. Sidecars restart per worker lifecycle.

if (!parentPort) {
  throw new Error('Usage scan worker must run with a parent port.')
}
const port = parentPort

// Rate-limit file progress to avoid waking main per file while keeping the no-progress deadline alive.
const PROGRESS_POST_INTERVAL_MS = 1_000

function createProgressReporter(id: number): (count: number) => void {
  let filesScanned = 0
  let lastPostedAt = 0
  return (count) => {
    filesScanned += count
    const now = Date.now()
    if (now - lastPostedAt < PROGRESS_POST_INTERVAL_MS) {
      return
    }
    lastPostedAt = now
    const progress: UsageScanWorkerProgress = { id, filesScanned }
    port.postMessage(progress)
  }
}

async function runRequest(
  request: UsageScanWorkerRequest,
  onFilesScanned: (count: number) => void
): Promise<UsageScanWorkerValue> {
  if (request.operation === 'splitCacheFile') {
    return {
      operation: 'splitCacheFile',
      ...(await (request.providerId === 'claude'
        ? splitClaudeUsageCacheFile(request)
        : splitUsageCacheFile(request)))
    }
  }
  if (request.operation === 'claudeChatTurn') {
    return {
      operation: 'claudeChatTurn',
      session: await readClaudeReusedChatWindowUsage(request.turn, request.profileDirs)
    }
  }
  request.sourceCache.timeZone = getUsageTimeZoneKey()
  return runScan(request, onFilesScanned)
}

async function runScan(
  request: UsageScanWorkerScanBody,
  onFilesScanned: (count: number) => void
): Promise<UsageScanWorkerValue> {
  // The switch narrows each provider's cache type without assertions.
  switch (request.providerId) {
    case 'claude': {
      const previous = await readClaudeUsageSourceCache(request.sourceCache, true)
      const result = await scanClaudeUsageFiles(
        request.worktrees,
        previous.sources,
        onFilesScanned,
        request.profileDirs,
        previous.verifiedSources,
        previous.accountAttributionAvailable === false ? [] : request.accountRoots,
        previous.reuseProjections ?? false,
        (files) =>
          checkpointSourceCache(() => writeClaudeUsageSourceCache(request.sourceCache, files))
      )
      try {
        await persistClaudeUsageSourceCache(request.sourceCache, result.processedFiles, previous)
      } catch (error) {
        console.warn('[usage-scan] Could not persist the per-source usage cache:', error)
      }
      return {
        operation: 'scan',
        providerId: 'claude',
        sessions: result.sessions,
        dailyAggregates: result.dailyAggregates
      }
    }
    case 'codex': {
      const previous = await readUsageSourceCacheForScan<CodexUsagePersistedFile>(
        request.sourceCache
      )
      const result = await scanCodexUsageFiles(
        request.worktrees,
        previous.sources,
        onFilesScanned,
        previous.reuseProjections,
        previous.accountAttributionAvailable,
        (files) => checkpointSourceCache(() => writeUsageSourceCache(request.sourceCache, files))
      )
      if (
        !(await canKeepUsageSourceCache(request.sourceCache.path, previous, result.processedFiles))
      ) {
        await persistSourceCache(request.sourceCache, result.processedFiles)
      }
      return {
        operation: 'scan',
        providerId: 'codex',
        sessions: result.sessions,
        dailyAggregates: result.dailyAggregates
      }
    }
    case 'opencode': {
      const previous = await readUsageSourceCacheForScan<OpenCodeUsagePersistedDatabase>(
        request.sourceCache
      )
      const result = await scanOpenCodeUsageDatabases(
        request.worktrees,
        normalizeOpenCodeUsagePersistedDatabases(previous.sources),
        onFilesScanned,
        request.accountSources,
        previous.reuseProjections,
        previous.accountAttributionAvailable
      )
      await persistSourceCache(request.sourceCache, result.processedDatabases)
      return {
        operation: 'scan',
        providerId: 'opencode',
        sessions: result.sessions,
        dailyAggregates: result.dailyAggregates
      }
    }
    case 'antigravity': {
      const { signal } = request
      signal.throwIfAborted()
      configureOpenCodeWslReaders(request.wsl.readers)
      // Raw meter readings are attributed against the current worktrees on every scan.
      const sourceCache = { ...request.sourceCache, worktreeFingerprint: null }
      const result = await scanAntigravityUsage(
        await conversationRoots(request.userData, request.wsl.geminiHomes, signal, () =>
          onFilesScanned(0)
        ),
        request.worktrees,
        await readUsageSourceCache<CachedConversation>(sourceCache),
        onFilesScanned,
        (sources) =>
          checkpointSourceCache(() => writeUsageSourceCache(sourceCache, sources, signal), signal),
        request.force,
        signal,
        request.wsl.unregisteredDistros
      )
      signal.throwIfAborted()
      await persistSourceCache(sourceCache, result.sources, signal)
      signal.throwIfAborted()
      return {
        operation: 'scan',
        providerId: 'antigravity',
        wslReadFailed: result.wslReadFailed,
        failedWslDistros: result.failedWslDistros,
        reportTimeZone: result.reportTimeZone,
        incomplete: result.incomplete,
        coverage: result.coverage,
        sessions: result.sessions,
        dailyAggregates: result.dailyAggregates
      }
    }
    case 'muse': {
      const previous = await loadUsageSourceCache<MuseUsagePersistedFile>(
        request.sourceCache,
        'batched'
      )
      const result = await scanMuseUsageFiles(
        request.worktrees,
        normalizeMuseUsagePersistedFiles(previous.sources),
        onFilesScanned
      )
      if (
        !(await canKeepUsageSourceCache(request.sourceCache.path, previous, result.processedFiles))
      ) {
        await persistSourceCache(request.sourceCache, result.processedFiles)
      }
      return {
        operation: 'scan',
        providerId: 'muse',
        sessions: result.sessions,
        dailyAggregates: result.dailyAggregates
      }
    }
  }
}

// A failed checkpoint only costs resume progress; the scan keeps going.
async function checkpointSourceCache(
  write: () => Promise<void>,
  signal?: AbortSignal
): Promise<void> {
  try {
    await write()
  } catch (error) {
    signal?.throwIfAborted()
    console.warn('[usage-scan] Could not checkpoint the per-source usage cache:', error)
  }
}

// Cache persistence failure must not fail a successful scan; next time it starts colder.
async function persistSourceCache(
  sourceCache: UsageSourceCacheRef,
  sources: readonly unknown[],
  signal?: AbortSignal
): Promise<void> {
  try {
    await writeUsageSourceCache(sourceCache, sources, signal)
  } catch (error) {
    signal?.throwIfAborted()
    console.warn('[usage-scan] Could not persist the per-source usage cache:', error)
  }
}

async function handleRequest(request: UsageScanWorkerRequest): Promise<UsageScanWorkerResponse> {
  try {
    return {
      id: request.id,
      ok: true,
      value: await runRequest(request, createProgressReporter(request.id))
    }
  } catch (err) {
    return { id: request.id, ok: false, error: errorMessage(err) }
  }
}

const controllers = new Map<number, AbortController>()
port.on('message', (command: UsageScanWorkerCommand) => {
  if (command.operation === 'cancel') {
    controllers.get(command.id)?.abort()
    return
  }
  let request: UsageScanWorkerRequest
  if (command.operation === 'scan' && command.providerId === 'antigravity') {
    const controller = new AbortController()
    controllers.set(command.id, controller)
    request = { ...command, signal: controller.signal }
  } else {
    request = command
  }
  void handleRequest(request).then((response) => {
    controllers.delete(request.id)
    try {
      port.postMessage(response)
    } catch {
      // Reject non-cloneable results immediately instead of leaving the caller to time out.
      port.postMessage({
        id: request.id,
        ok: false,
        error: 'Usage scan worker result could not be serialized.'
      })
    }
  })
})
