import type { AiVaultScanIssue } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { isSqliteAvailable } from '../../../sqlite/sync-database'
import { AiVaultScanIssueError } from '../../parsing/session-scan-issues'
import { throwIfAiVaultScanCancelled } from '../../scan-lifecycle/ai-vault-scan-cancellation'
import { getNativeOpenCodeSqliteClient } from '../opencode/reader-transport/session-scanner-opencode-sqlite-shared-client'
import {
  existingOpenCodeWslClient,
  openCodeWslClient,
  openCodeWslPath
} from '../opencode/reader-transport/session-scanner-opencode-wsl-client'
import { runOpenCodeSqliteScanRequest } from '../opencode/sqlite/session-scanner-opencode-sqlite-scan-scope'
import {
  commitCachedSummaryRead,
  deleteCachedSummaryDb,
  getReusableCachedSummaryDb,
  pickCachedSummaryValues,
  probeAntigravitySummaryDb,
  summaryCrossScanCacheKey,
  type SummaryDbProbe
} from './session-scanner-antigravity-summaries-cross-scan-cache'
import type { AntigravitySummaryBatchReader } from './session-scanner-antigravity-summaries-lookup'

export {
  createAntigravitySummaryWorkspaceLookup,
  type AntigravitySummaryBatchReader
} from './session-scanner-antigravity-summaries-lookup'

const SUMMARY_IPC_CHUNK = 2_000
// Worker caches at most 12 handles (GUEST_HANDLE_CACHE_LIMIT); cap close tracking so fleet scans send O(1) closes.
const MAX_TRACKED_SUMMARY_DBS = 16

function evictOverflow<K>(c: { size: number; keys(): IterableIterator<K>; delete(k: K): unknown }) {
  const oldest = c.size > MAX_TRACKED_SUMMARY_DBS ? c.keys().next().value : undefined
  if (oldest !== undefined) {
    c.delete(oldest)
  }
}

function rethrowIfAborted(error: unknown, signal?: AbortSignal): void {
  throwIfAiVaultScanCancelled(signal)
  if (error instanceof Error && error.name === 'AbortError') {
    throw error
  }
}

const PERMANENT_CORRUPT_SQLITE_RE =
  /file is not a database|database disk image is malformed|SQLITE_NOTADB|SQLITE_CORRUPT/i

const isPermanentCorruptSqliteError = (error: unknown): boolean =>
  PERMANENT_CORRUPT_SQLITE_RE.test(error instanceof Error ? error.message : String(error))

export type AntigravitySummaryColumn = 'workspaces' | 'titles' | 'subagents'

/**
 * Scan-scoped reader that routes both local and WSL conversation_summaries.db queries off the
 * scanner service event loop (native worker thread / WSL guest reader) and closes cached handles on dispose.
 */
export function createAntigravitySummaryWorkspaceSession(options?: {
  signal?: AbortSignal
  onIssue?: (issue: AiVaultScanIssue) => void
}): {
  readWorkspaces: AntigravitySummaryBatchReader
  readTitles: AntigravitySummaryBatchReader
  readSubagents: AntigravitySummaryBatchReader
  sawPreparingReader: () => boolean
  sawTransientFailure: (dbPath: string) => boolean
  sawTitleTransientFailure: (dbPath: string) => boolean
  /** One stat per database and session, shared by every read. */
  probeDb: (dbPath: string) => Promise<SummaryDbProbe | null>
  sawSubagentTransientFailure: (dbPath: string) => boolean
  dispose: () => void
} {
  const signal = options?.signal
  const onIssue = options?.onIssue
  let disposed = false
  let preparingReader = false
  const transientFailures: Record<AntigravitySummaryColumn, Set<string>> = {
    workspaces: new Set(),
    titles: new Set(),
    subagents: new Set()
  }
  const probeCache = new Map<string, Promise<SummaryDbProbe | null>>()
  let touchedNativeClient: Awaited<ReturnType<typeof getNativeOpenCodeSqliteClient>> | null = null
  const touchedNativeDbs = new Set<string>()
  const touchedWslDbs = new Map<string, { distro: string; linuxPath: string }>()

  function probeDb(dbPath: string): Promise<SummaryDbProbe | null> {
    const existing = probeCache.get(dbPath)
    if (existing) {
      return existing
    }
    const pending = (async (): Promise<SummaryDbProbe | null> => {
      throwIfAiVaultScanCancelled(signal)
      if (disposed || (!openCodeWslPath(dbPath) && !isSqliteAvailable())) {
        return null
      }
      return probeAntigravitySummaryDb({
        dbPath,
        signal,
        isDisposed: () => disposed,
        onTransientStatFailure: () => {
          transientFailures.workspaces.add(dbPath)
          transientFailures.titles.add(dbPath)
          transientFailures.subagents.add(dbPath)
        }
      })
    })()
    probeCache.set(dbPath, pending)
    return pending
  }

  const readRows = async (
    which: AntigravitySummaryColumn,
    dbPath: string,
    conversationIds: readonly string[]
  ): Promise<Map<string, string> | null> => {
    throwIfAiVaultScanCancelled(signal)
    if (disposed || conversationIds.length === 0) {
      return new Map()
    }
    const wsl = openCodeWslPath(dbPath)
    const probe = await probeDb(dbPath)
    const cacheKey = summaryCrossScanCacheKey(which, dbPath)
    if (!probe) {
      deleteCachedSummaryDb(cacheKey)
      return null
    }
    const cached = getReusableCachedSummaryDb(cacheKey, probe)
    let idsToFetch: readonly string[] = conversationIds
    if (cached) {
      if (cached.schemaMissing) {
        return null
      }
      const missingIds = conversationIds.filter((id) => !cached.values.has(id))
      if (missingIds.length === 0) {
        return pickCachedSummaryValues(cached.values, conversationIds)
      }
      idsToFetch = missingIds
    }
    let hadTransientFailure = false
    const fetched = await readChunkedViaWorker({
      dbPath,
      readerDbPath: wsl ? wsl.linuxPath : dbPath,
      conversationIds: idsToFetch,
      signal,
      onIssue,
      onPreparing: () => {
        preparingReader = true
      },
      onTransientFailure: () => {
        hadTransientFailure = true
        transientFailures[which].add(dbPath)
      },
      getClient: async (requestSignal) => {
        if (wsl) {
          const client = await openCodeWslClient(wsl.distro, dbPath, requestSignal)
          const key = `${wsl.distro.toLowerCase()}\0${wsl.linuxPath}`
          touchedWslDbs.delete(key)
          touchedWslDbs.set(key, wsl)
          evictOverflow(touchedWslDbs)
          return client
        }
        const client = await getNativeOpenCodeSqliteClient()
        touchedNativeClient = client
        touchedNativeDbs.delete(dbPath)
        touchedNativeDbs.add(dbPath)
        evictOverflow(touchedNativeDbs)
        return client
      },
      read: (client, readerDbPath, ids, requestSignal) =>
        readAntigravitySummaryColumn(client, which, readerDbPath, ids, requestSignal)
    })
    return commitCachedSummaryRead({
      cacheKey,
      probe,
      cached,
      conversationIds,
      fetchedIds: idsToFetch,
      fetched,
      hadTransientFailure,
      disposed
    })
  }

  return {
    readWorkspaces: (dbPath, conversationIds) => readRows('workspaces', dbPath, conversationIds),
    readTitles: (dbPath, conversationIds) => readRows('titles', dbPath, conversationIds),
    readSubagents: (dbPath, conversationIds) => readRows('subagents', dbPath, conversationIds),
    sawPreparingReader: () => preparingReader,
    sawTransientFailure: (dbPath: string) => transientFailures.workspaces.has(dbPath),
    sawTitleTransientFailure: (dbPath: string) => transientFailures.titles.has(dbPath),
    sawSubagentTransientFailure: (dbPath: string) => transientFailures.subagents.has(dbPath),
    probeDb,
    dispose() {
      disposed = true
      probeCache.clear()
      for (const set of Object.values(transientFailures)) {
        set.clear()
      }
      if (touchedNativeClient && touchedNativeDbs.size > 0) {
        const client = touchedNativeClient
        for (const dbPath of touchedNativeDbs) {
          void client.closeAntigravitySummaryWorkspaces(dbPath).catch(() => {})
        }
      }
      touchedNativeClient = null
      touchedNativeDbs.clear()
      for (const { distro, linuxPath } of touchedWslDbs.values()) {
        void existingOpenCodeWslClient(distro)
          ?.closeAntigravitySummaryWorkspaces(linuxPath)
          .catch(() => {})
      }
      touchedWslDbs.clear()
    }
  }
}

async function readChunkedViaWorker(args: {
  dbPath: string
  readerDbPath: string
  conversationIds: readonly string[]
  signal?: AbortSignal
  onIssue?: (issue: AiVaultScanIssue) => void
  onPreparing?: () => void
  onTransientFailure?: () => void
  getClient: (
    requestSignal?: AbortSignal
  ) => Promise<Awaited<ReturnType<typeof getNativeOpenCodeSqliteClient>>>
  read: (
    client: Awaited<ReturnType<typeof getNativeOpenCodeSqliteClient>>,
    readerDbPath: string,
    conversationIds: readonly string[],
    signal?: AbortSignal
  ) => Promise<[string, string][] | null>
}): Promise<Map<string, string> | null> {
  try {
    const resolved = new Map<string, string>()
    for (let start = 0; start < args.conversationIds.length; start += SUMMARY_IPC_CHUNK) {
      throwIfAiVaultScanCancelled(args.signal)
      const chunk = args.conversationIds.slice(start, start + SUMMARY_IPC_CHUNK)
      const entries = await runOpenCodeSqliteScanRequest(
        args.signal,
        async (requestSignal) => {
          const client = await args.getClient(requestSignal)
          return args.read(client, args.readerDbPath, chunk, requestSignal)
        },
        'antigravity'
      )
      if (entries === null) {
        return null
      }
      for (const [id, workspace] of entries) {
        resolved.set(id, workspace)
      }
    }
    return resolved
  } catch (error) {
    rethrowIfAborted(error, args.signal)
    if (
      error instanceof AiVaultScanIssueError &&
      error.text.messageCode === 'openCodeWslReaderPreparing'
    ) {
      args.onPreparing?.()
      args.onIssue?.({
        agent: 'antigravity',
        kind: 'scope',
        path: args.dbPath,
        ...error.text
      })
    }
    if (!isPermanentCorruptSqliteError(error)) {
      args.onTransientFailure?.()
    }
    return null
  }
}

/**
 * One-shot workspace URI lookup for specific conversation IDs from conversation_summaries.db.
 * Returns `null` when the database is absent, unreadable, or lacks the expected schema.
 */
export async function readLocalAntigravitySummaryWorkspaces(
  dbPath: string,
  conversationIds: readonly string[],
  signal?: AbortSignal
): Promise<Map<string, string> | null> {
  const session = createAntigravitySummaryWorkspaceSession({ signal })
  try {
    return await session.readWorkspaces(dbPath, conversationIds)
  } finally {
    session.dispose()
  }
}

/** One-shot title lookup for the `/resume` picker names `agy` keeps only in conversation_summaries.db. */
export async function readLocalAntigravitySummaryTitles(
  dbPath: string,
  conversationIds: readonly string[],
  signal?: AbortSignal
): Promise<Map<string, string> | null> {
  const session = createAntigravitySummaryWorkspaceSession({ signal })
  try {
    const result = await session.readTitles(dbPath, conversationIds)
    if (result !== null) {
      return result
    }
    // Corrupt or schema-less DBs fail permanently until modified; return empty so callers can cache under stat signature.
    return session.sawTitleTransientFailure(dbPath) ? null : new Map()
  } finally {
    session.dispose()
  }
}

function readAntigravitySummaryColumn(
  client: Awaited<ReturnType<typeof getNativeOpenCodeSqliteClient>>,
  which: AntigravitySummaryColumn,
  dbPath: string,
  conversationIds: readonly string[],
  signal?: AbortSignal
): Promise<[string, string][] | null> {
  const args = { dbPath, conversationIds }
  return which === 'titles'
    ? client.readAntigravitySummaryTitles(args, signal)
    : which === 'subagents'
      ? client.readAntigravitySummarySubagents(args, signal)
      : client.readAntigravitySummaryWorkspaces(args, signal)
}
