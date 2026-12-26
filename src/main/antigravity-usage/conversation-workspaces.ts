import { basename, dirname, join, sep } from 'node:path'
import {
  ANTIGRAVITY_ACP_HOME,
  ANTIGRAVITY_HISTORY_ROOTS
} from '../../shared/agent-session/lifecycle/provider-handles/antigravity-session-origin'
import {
  createAntigravityWorkspaceResolver,
  type AntigravityWorkspaceTarget,
  readLocalAntigravityHistory
} from '../ai-vault/scanners/antigravity/session-scanner-antigravity-history'
import { isMissingTranscriptPathError } from '../ai-vault/discovery/session-path-absence'
import { waitForPromiseWithSignal } from '../../shared/concurrency/abort-signal-reason'
import { isPosixAbsolutePath } from '../../shared/file-access/cross-platform-path'
import {
  foldWslUncPathCaseInsensitiveParts,
  parseWslUncPath,
  toWindowsWslUncPath
} from '../../shared/file-access/wsl-paths'
import { openCodeWslPath } from '../ai-vault/scanners/opencode/reader-transport/session-scanner-opencode-wsl-client'
import { parseJsonObject } from '../ai-vault/parsing/session-json-object'
import { resolveUsagePath } from '../usage/worktree-attribution/usage-worktree-resolver'
import {
  wslGatedLstat,
  wslGatedReadFile
} from '../native-chat/transcript-filesystem/wsl-transcript-fs-access'
import {
  openAntigravitySummaryDb,
  queryAntigravitySummaryWorkspaces
} from '../ai-vault/scanners/antigravity/session-scanner-antigravity-summaries-db-query'
import type { CachedConversation, Source } from './conversation-sources'

export function readLocalAntigravitySummaryWorkspaces(
  dbPath: string,
  ids: readonly string[]
): Map<string, string> {
  const opened = openAntigravitySummaryDb(dbPath)
  if (!opened) {
    return new Map()
  }
  try {
    return new Map(queryAntigravitySummaryWorkspaces(opened, ids) ?? [])
  } finally {
    opened.close()
  }
}

// Older CLI histories may keep the workspace only in history.jsonl or the metadata index.
export async function resolveLegacyWorkspaces(
  root: string,
  sources: Source[],
  workspaces: Map<string, string>,
  signal?: AbortSignal,
  onProgress?: () => void
) {
  if (!ANTIGRAVITY_HISTORY_ROOTS.some((name) => name === basename(root))) {
    return false
  }
  const history = join(root, 'history.jsonl')
  const cache = join(root, 'cache')
  let unavailable = false
  const resolver = createAntigravityWorkspaceResolver(async (path) => {
    try {
      if (dirname(path) === cache && !(await wslGatedLstat(cache, 'scan', signal)).isDirectory()) {
        return null
      }
      if (!(await wslGatedLstat(path, 'scan', signal)).isFile()) {
        return null
      }
      return await readLocalAntigravityHistory(
        path,
        signal,
        () => {
          unavailable = true
        },
        { retryDenied: true }
      )
    } catch (error) {
      signal?.throwIfAborted()
      if (!isMissingTranscriptPathError(error)) {
        unavailable = true
      }
      return null
    }
  })
  for (const source of sources) {
    if (workspaces.has(source.id)) {
      continue
    }
    signal?.throwIfAborted()
    const { cwd } = await resolver.enrich<AntigravityWorkspaceTarget>(
      { agent: 'antigravity', filePath: source.path, sessionId: source.id, cwd: null },
      history
    )
    onProgress?.()
    if (cwd) {
      workspaces.set(source.id, cwd)
    }
  }
  return unavailable
}

async function readWorkspaceMetadata(source: Source, signal?: AbortSignal) {
  let found = false
  try {
    const directory = join(source.root, 'conversations')
    if (!(await wslGatedLstat(directory, 'scan', signal)).isDirectory()) {
      return null
    }
    const meta = join(directory, `${source.id}.meta`)
    const stat = await wslGatedLstat(meta, 'scan', signal)
    if (!stat.isFile() || stat.size > 65536) {
      return undefined
    }
    found = true
    const data = parseJsonObject(await wslGatedReadFile(meta, 'utf8', 'scan', signal))
    if (!data || (data.cwd != null && typeof data.cwd !== 'string')) {
      return undefined
    }
    return data.cwd?.trim() || null
  } catch (error) {
    signal?.throwIfAborted()
    return !found && isMissingTranscriptPathError(error) ? null : undefined
  }
}

// ACP writes its actual session directory in the sidecar, even when a summary exists.
export async function conversationCwd(source: Source, signal?: AbortSignal) {
  let cwd = source.cwd
  const parent = basename(dirname(source.root))
  const acp =
    basename(source.root) === ANTIGRAVITY_ACP_HOME ||
    parent === 'agy-sessions' ||
    parent === 'sessions'
  if (!cwd || acp) {
    const metadata = await readWorkspaceMetadata(source, signal)
    if (metadata === undefined) {
      return undefined
    }
    cwd = metadata ?? cwd
  }
  if (!cwd) {
    return source.workspaceUnavailable ? undefined : null
  }
  const share = openCodeWslPath(source.root)
  if (share && isPosixAbsolutePath(cwd)) {
    return toWindowsWslUncPath(cwd, share.distro)
  }
  return waitForPromiseWithSignal(resolveUsagePath(cwd), signal)
}

export function historyPathKey(path: string) {
  return foldWslUncPathCaseInsensitiveParts(path) ?? path
}

// Reuse the current UNC spelling without folding case in a Linux path.
export function alignHistoryRoots(
  records: CachedConversation[],
  roots: string[],
  unregistered: readonly string[]
) {
  const current = new Map(roots.map((root) => [historyPathKey(root), root]))
  const removed = new Set(unregistered)
  const cached = new Map<string, CachedConversation>()
  for (const entry of records) {
    const root = current.get(historyPathKey(entry.root))
    if (
      !root &&
      removed.size &&
      removed.has(parseWslUncPath(entry.root)?.distro.toLowerCase() ?? '')
    ) {
      continue
    }
    if (!root || root === entry.root) {
      cached.set(entry.path, entry)
    } else if (entry.path.startsWith(entry.root + sep)) {
      const path = root + entry.path.slice(entry.root.length)
      cached.set(path, { ...entry, root, path })
    }
  }
  return cached
}
