import { normalizeWindowsTranscriptPath } from '../../shared/file-access/wsl-paths'
import { waitForPromiseWithSignal } from '../../shared/concurrency/abort-signal-reason'
import type { ConversationReadings } from './measured-calls'
import { createHash } from 'node:crypto'
import { isMissingTranscriptPathError } from '../ai-vault/discovery/session-path-absence'
import {
  wslGatedLstat,
  wslGatedReaddir
} from '../native-chat/transcript-filesystem/wsl-transcript-fs-access'
import {
  openCodeWslPath,
  openCodeWslClient
} from '../ai-vault/scanners/opencode/reader-transport/session-scanner-opencode-wsl-client'
import {
  ANTIGRAVITY_CHUNK_KINDS,
  compareAntigravityChunkFileNames,
  isAntigravityChunkFileName
} from '../ai-vault/scanners/antigravity/session-scanner-antigravity-paths'
import { resolveLegacyWorkspaces } from './conversation-workspaces'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  ANTIGRAVITY_ACP_HOME,
  ANTIGRAVITY_HISTORY_ROOTS,
  ANTIGRAVITY_USAGE_ROOTS
} from '../../shared/agent-session/lifecycle/provider-handles/antigravity-session-origin'
import { isSqliteAvailable } from '../sqlite/sync-database'
import { readAntigravitySummaryWorkspacesByIds } from '../ai-vault/scanners/antigravity/session-scanner-antigravity-summaries-db-query'

type Discovery = { unavailable: Set<string>; signal?: AbortSignal }

async function isDirectory(path: string, scan: Discovery, affectedPath = path) {
  try {
    return (await wslGatedLstat(path, 'scan', scan.signal)).isDirectory()
  } catch (error) {
    scan.signal?.throwIfAborted()
    if (!isMissingTranscriptPathError(error)) {
      scan.unavailable.add(affectedPath)
    }
    return false
  }
}

async function entries(path: string, scan: Discovery) {
  if (!(await isDirectory(path, scan))) {
    return []
  }
  try {
    return await wslGatedReaddir(path, 'scan', scan.signal)
  } catch (error) {
    scan.signal?.throwIfAborted()
    if (!isMissingTranscriptPathError(error)) {
      if (!(error instanceof Error && 'code' in error)) {
        throw error
      }
      scan.unavailable.add(path)
    }
    return []
  }
}

export type ConversationRoots = {
  roots: string[]
  listedSlotParents: Set<string>
  unavailableSlotParents?: ReadonlySet<string>
}

export async function conversationRoots(
  userData: string,
  wslGeminiHomes: string[],
  signal?: AbortSignal,
  onProgress?: () => void
): Promise<ConversationRoots> {
  // WSL paths are authorized before the worker starts, including custom GEMINI_HOME.
  const local = [process.env.GEMINI_HOME, join(homedir(), '.gemini')].filter(
    (home): home is string => !!home && !openCodeWslPath(normalizeWindowsTranscriptPath(home))
  )
  const homes = [...new Set([...local, ...wslGeminiHomes])]
  const managed = [join(userData, 'antigravity-agy-chat'), join(userData, 'antigravity-chat')]
  const roots: string[] = []
  const listedSlotParents = new Set<string>()
  const scan = { unavailable: new Set<string>(), signal }
  const parents = [
    join(userData, 'agy-sessions'),
    ...[...homes, ...managed].map((home) => join(home, 'sessions'))
  ]
  for (const parent of parents) {
    const slots = await entries(parent, scan)
    onProgress?.()
    if (!scan.unavailable.has(parent)) {
      listedSlotParents.add(parent)
    }
    roots.push(...slots.flatMap((s) => (s.isDirectory() ? join(parent, s.name) : [])).sort())
  }
  for (const home of homes) {
    roots.push(...ANTIGRAVITY_USAGE_ROOTS.map((name) => join(home, name)))
  }
  for (const home of managed) {
    roots.push(
      ...[...ANTIGRAVITY_HISTORY_ROOTS, ANTIGRAVITY_ACP_HOME].map((name) => join(home, name))
    )
  }
  return { roots: [...new Set(roots)], listedSlotParents, unavailableSlotParents: scan.unavailable }
}

export type CachedConversation = Awaited<ReturnType<typeof fingerprint>> &
  Source &
  ConversationReadings & { incomplete?: boolean; failedRead?: boolean }

export type Source = {
  id: string
  root: string
  path: string
  database: boolean
  cwd: string | null
  chunks?: string[]
  fallbackPath?: string
  workspaceUnavailable?: boolean
}

async function transcriptSources(
  root: string,
  id: string,
  scan: Discovery,
  fallbackKind?: string
): Promise<Source[]> {
  const conversation = join(root, 'brain', id)
  const system = join(conversation, '.system_generated')
  const logs = join(system, 'logs')
  const sources: Source[] = []
  if (!(await isDirectory(conversation, scan)) || !(await isDirectory(system, scan))) {
    return sources
  }
  const contents = await entries(logs, scan)
  const chunks = join(logs, 'chunks')
  const hasChunks = contents.some((item) => item.name === 'chunks' && item.isDirectory())
  for (const kind of fallbackKind ? [fallbackKind] : ANTIGRAVITY_CHUNK_KINDS) {
    const name = `${kind}.jsonl`
    if (!fallbackKind && contents.some((item) => item.name === name && item.isFile())) {
      sources.push({
        id,
        root,
        path: join(logs, name),
        database: false,
        cwd: null,
        fallbackPath: hasChunks ? join(chunks, kind) : undefined
      })
      continue
    }
    const path = join(chunks, kind)
    // A sibling kind served by its current standalone log must not replay stale chunks.
    if (!hasChunks || !(await isDirectory(chunks, scan, path))) {
      continue
    }
    const files = (await entries(path, scan))
      .filter((item) => item.isFile() && isAntigravityChunkFileName(item.name))
      .map((item) => item.name)
      .sort(compareAntigravityChunkFileNames)
    if (files.length) {
      sources.push({ id, root, path, chunks: files, database: false, cwd: null })
    }
  }
  return sources
}

export async function fallbackChunks(
  source: Source,
  signal?: AbortSignal
): Promise<Source | { unavailablePath: string } | null> {
  if (source.database || source.chunks) {
    return null
  }
  const brain = join(source.root, 'brain')
  const logs = join(brain, source.id, '.system_generated', 'logs')
  const kind = ANTIGRAVITY_CHUNK_KINDS.find((name) => source.path === join(logs, `${name}.jsonl`))
  if (!kind) {
    return null
  }
  const scan = { unavailable: new Set<string>(), signal }
  if ((await isDirectory(source.root, scan)) && (await isDirectory(brain, scan))) {
    const [series] = await transcriptSources(source.root, source.id, scan, kind)
    if (series) {
      return { ...series, cwd: source.cwd }
    }
  }
  return scan.unavailable.size ? { unavailablePath: join(logs, 'chunks', kind) } : null
}

export async function discoverSources(
  roots: string[],
  scan: Discovery & { onProgress: () => void }
): Promise<Map<string, Source[]>> {
  const { signal, onProgress } = scan
  const sources = new Map<string, Source[]>()
  for (const root of roots) {
    signal?.throwIfAborted()
    if (!(await isDirectory(root, scan))) {
      onProgress()
      continue
    }
    const dbDir = join(root, 'conversations')
    const brain = join(root, 'brain')
    const candidates: Source[] = []
    for (const entry of await entries(dbDir, scan)) {
      if (entry.isFile() && entry.name.endsWith('.db')) {
        const id = entry.name.slice(0, -3)
        const path = join(dbDir, entry.name)
        candidates.push({ id, root, path, database: true, cwd: null })
      }
    }
    for (const entry of await entries(brain, scan)) {
      if (entry.isDirectory()) {
        signal?.throwIfAborted()
        candidates.push(...(await transcriptSources(root, entry.name, scan)))
        onProgress()
      }
    }
    const ids = [...new Set(candidates.map((source) => source.id))]
    let workspaceUnavailable = false
    let workspaces = new Map<string, string>()
    const dbPath = join(root, 'conversation_summaries.db')
    const wsl = openCodeWslPath(dbPath)
    if (ids.length && (wsl || isSqliteAvailable())) {
      try {
        if (!(await wslGatedLstat(dbPath, 'scan', signal)).isFile()) {
          throw new Error('Expected a regular summary database')
        }
        if (wsl) {
          const client = await openCodeWslClient(wsl.distro, dbPath, signal)
          try {
            for (let offset = 0; offset < ids.length; offset += 2000) {
              const conversationIds = ids.slice(offset, offset + 2000)
              const rows = await client.readAntigravitySummaryWorkspaces(
                { dbPath: wsl.linuxPath, conversationIds },
                signal
              )
              onProgress()
              for (const [id, cwd] of rows ?? []) {
                workspaces.set(id, cwd)
              }
            }
          } finally {
            const close = client.closeAntigravitySummaryWorkspaces(wsl.linuxPath)
            await waitForPromiseWithSignal(close, signal)
          }
        } else {
          const rows = readAntigravitySummaryWorkspacesByIds(dbPath, ids)
          workspaces = new Map(rows)
        }
      } catch (error) {
        signal?.throwIfAborted()
        workspaceUnavailable = !isMissingTranscriptPathError(error)
      }
    }
    if (await resolveLegacyWorkspaces(root, candidates, workspaces, signal, onProgress)) {
      workspaceUnavailable = true
    }
    onProgress()
    for (const source of candidates) {
      source.workspaceUnavailable = workspaceUnavailable
      source.cwd = workspaces.get(source.id) ?? null
      const group = sources.get(source.id) ?? []
      group.push(source)
      sources.set(source.id, group)
    }
  }
  return sources
}

export async function fingerprint(source: Source, signal?: AbortSignal) {
  const main = await wslGatedLstat(source.path, 'scan', signal)
  if (source.chunks) {
    if (!main.isDirectory()) {
      return null
    }
    let mtimeMs = 0
    let size = 0
    const hash = createHash('sha256')
    for (const name of source.chunks) {
      const file = await wslGatedLstat(join(source.path, name), 'scan', signal)
      if (!file.isFile()) {
        return null
      }
      hash.update(JSON.stringify([name, file.ino, file.ctimeMs, file.mtimeMs, file.size]))
      mtimeMs = Math.max(mtimeMs, file.mtimeMs)
      size += file.size
    }
    return { mtimeMs, size, walSize: 0, walMtimeMs: 0, fileIdentity: hash.digest('hex') }
  }
  if (!main.isFile()) {
    return null
  }
  const wal = source.database
    ? await wslGatedLstat(`${source.path}-wal`, 'scan', signal).catch((error: unknown) => {
        signal?.throwIfAborted()
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
          return null
        }
        throw error
      })
    : null
  if (wal && !wal.isFile()) {
    return null
  }
  return {
    mtimeMs: main.mtimeMs,
    size: main.size,
    walSize: wal?.size ?? 0,
    walMtimeMs: wal?.size ? wal.mtimeMs : 0,
    fileIdentity: JSON.stringify([main.dev, main.ino, main.ctimeMs, wal?.ino, wal?.ctimeMs])
  }
}
