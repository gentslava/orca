import { waitForPromiseWithSignal } from '#shared/concurrency/abort-signal-reason'
import { alignHistoryRoots, conversationCwd, historyPathKey } from './conversation-workspaces'
import {
  openCodeWslPath,
  openCodeWslClient
} from '../../ai-vault/scanners/opencode/reader-transport/session-scanner-opencode-wsl-client'
import { dirname, join, sep } from 'node:path'
import type { UsageScanWorktreeRef } from '../provider-lifecycle/usage-provider-contract'
import { attributeUsageEvent } from '../worktree-attribution/usage-event-attribution'
import { createUsageWorktreeResolver } from '../worktree-attribution/usage-worktree-resolver'
import {
  UsageScanReadBudget,
  createUsageScanCheckpointClock
} from '../source-input/usage-scan-pacing'
import {
  discoverSources,
  fallbackChunks,
  fingerprint,
  type ConversationRoots,
  type CachedConversation,
  type Source
} from './conversation-sources'
import { readConversationDatabase } from '../../ai-vault/scanners/antigravity/usage/conversation-database'
import {
  validCall,
  type ConversationReadings
} from '../../ai-vault/scanners/antigravity/usage/measured-calls'
import { conversationUsage, sourcePriority, hasDatedUsage } from './conversation-links'
import { readTranscript } from './transcript'
import { aggregation } from './aggregation'

export type { CachedConversation } from './conversation-sources'

type ReadOptions = { budget: UsageScanReadBudget; force: boolean; signal?: AbortSignal }

async function readSource(
  source: Source,
  cached: CachedConversation | undefined,
  { budget, force, signal }: ReadOptions
): Promise<CachedConversation | null> {
  const stamp = await fingerprint(source, signal)
  if (!stamp) {
    return null
  }
  if (
    !force &&
    cached &&
    !cached.incomplete &&
    !cached.failedRead &&
    cached.fileIdentity === stamp.fileIdentity &&
    cached.mtimeMs === stamp.mtimeMs &&
    cached.size === stamp.size &&
    cached.walSize === stamp.walSize &&
    cached.walMtimeMs === stamp.walMtimeMs
  ) {
    return { ...cached, ...source }
  }
  const wsl = source.database ? openCodeWslPath(source.path) : null
  let readings: ConversationReadings
  if (wsl) {
    const client = await openCodeWslClient(wsl.distro, source.path, signal)
    readings = await client.readAntigravityUsage(wsl.linuxPath, signal)
  } else if (source.database) {
    readings = readConversationDatabase(source.path)
  } else {
    readings = { ...(await readTranscript(source, signal)), ancestorIds: [] }
  }
  signal?.throwIfAborted()
  await waitForPromiseWithSignal(budget.consume(stamp.size + stamp.walSize), signal)
  return { ...source, ...stamp, ...readings }
}

function validSnapshot(entry: CachedConversation) {
  return (
    !!entry &&
    typeof entry.path === 'string' &&
    typeof entry.root === 'string' &&
    typeof entry.id === 'string' &&
    typeof entry.database === 'boolean' &&
    (entry.cwd === null || typeof entry.cwd === 'string') &&
    [entry.mtimeMs, entry.walMtimeMs].every(
      (value) => Number.isFinite(value) && Math.abs(value) <= 8.64e15
    ) &&
    [entry.size, entry.walSize].every((value) => Number.isSafeInteger(value) && value >= 0) &&
    (entry.fileIdentity === undefined || typeof entry.fileIdentity === 'string') &&
    (entry.incomplete === undefined || typeof entry.incomplete === 'boolean') &&
    (entry.failedRead === undefined || typeof entry.failedRead === 'boolean') &&
    Array.isArray(entry.ancestorIds) &&
    entry.ancestorIds.every((id) => typeof id === 'string') &&
    Array.isArray(entry.calls) &&
    entry.calls.every(validCall)
  )
}

type SourceRead =
  | { status: 'complete'; record: CachedConversation }
  | { status: 'partial'; record?: CachedConversation; observed?: CachedConversation }

async function readCandidate(
  source: Source,
  cached: CachedConversation | undefined,
  options: ReadOptions
): Promise<SourceRead> {
  try {
    const record = await readSource(source, cached, options)
    if (record && !record.incomplete) {
      return { status: 'complete', record }
    }
    return {
      status: 'partial',
      record: cached && !cached.incomplete ? cached : (record ?? cached),
      observed: record ?? undefined
    }
  } catch {
    // Discovery saw this source. Even ENOENT here can be a replacement in progress.
    options.signal?.throwIfAborted()
  }
  return { status: 'partial', record: cached }
}

async function readWithFallback(
  source: Source,
  cached: Map<string, CachedConversation>,
  options: ReadOptions
): Promise<SourceRead> {
  const primary = await readCandidate(source, cached.get(source.path), options)
  if (primary.status === 'complete') {
    return primary
  }
  const chunks = await fallbackChunks(source, options.signal)
  if (!chunks) {
    return primary
  }
  const last = cached.get('unavailablePath' in chunks ? chunks.unavailablePath : chunks.path)
  const backup: SourceRead =
    'unavailablePath' in chunks
      ? { status: 'partial', record: last }
      : await readCandidate(chunks, last, options)
  // Only a successful primary read can confirm that history was cleared.
  const candidate: SourceRead =
    backup.record && hasDatedUsage(backup.record)
      ? backup
      : { status: 'partial', record: last && hasDatedUsage(last) ? last : undefined }
  const { record } = candidate
  const prior = primary.record
  const observed = primary.observed
  if (
    !record ||
    (observed && record.mtimeMs < observed.mtimeMs) ||
    (prior && (record.mtimeMs < prior.mtimeMs || (!prior.incomplete && record.incomplete)))
  ) {
    return primary
  }
  return candidate
}

export async function scanAntigravityUsage(
  { roots, listedSlotParents, unavailableSlotParents }: ConversationRoots,
  worktrees: UsageScanWorktreeRef[],
  previous: CachedConversation[],
  progress: (count: number) => void,
  checkpoint: (sources: CachedConversation[]) => Promise<void>,
  force = false,
  signal?: AbortSignal,
  unregisteredDistros: readonly string[] = []
) {
  const unavailable = new Set(unavailableSlotParents)
  const due = createUsageScanCheckpointClock()
  const remaining = await discoverSources(roots, {
    unavailable,
    signal,
    onProgress: () => progress(0)
  })
  const cached = alignHistoryRoots(previous.filter(validSnapshot), roots, unregisteredDistros)
  const listed = new Set([...listedSlotParents].map(historyPathKey))
  const pastWorkspaces = new Map<string, string>()
  const offline = new Set<string>()
  const onlineRoots = new Set(roots)
  for (const entry of cached.values()) {
    if (entry.cwd) {
      pastWorkspaces.set(join(entry.root, entry.id), entry.cwd)
    }
    if (!onlineRoots.has(entry.root) && listed.has(historyPathKey(dirname(entry.root)))) {
      continue
    }
    if (
      !onlineRoots.has(entry.root) ||
      [...unavailable].some((dir) => entry.path === dir || entry.path.startsWith(dir + sep))
    ) {
      offline.add(entry.path)
      const group = remaining.get(entry.id) ?? []
      group.push(entry)
      remaining.set(entry.id, group)
    }
  }
  const current = new Map<string, CachedConversation>()
  const resolver = await waitForPromiseWithSignal(createUsageWorktreeResolver(worktrees), signal)
  const options = { budget: new UsageScanReadBudget(), force, signal }
  async function saveProgress() {
    const snapshot = [...current.values()]
    for (const pending of Array.from(remaining.values()).flat()) {
      signal?.throwIfAborted()
      const prior = cached.get(pending.path)
      const backup = pending.fallbackPath && cached.get(pending.fallbackPath)
      if (prior) {
        snapshot.push(prior)
      } else if (backup && (await fallbackChunks(pending, signal))) {
        // The last complete copy may live in chunks. Confirm it hasn't been removed.
        snapshot.push(backup)
      }
    }
    signal?.throwIfAborted()
    await checkpoint(snapshot)
  }

  for (const [id, sources] of remaining) {
    const workspaces = new Map<string, string | null>()
    let hasDatabase = false
    for (const source of sources.sort(sourcePriority)) {
      signal?.throwIfAborted()
      if (hasDatabase && !source.database) {
        break
      }
      const isOffline = offline.has(source.path)
      const result = isOffline ? null : await readWithFallback(source, cached, options)
      let record = result ? result.record : cached.get(source.path)
      if (result?.status === 'partial' || record?.incomplete || (isOffline && record?.failedRead)) {
        unavailable.add(source.path)
      }
      if (!record) {
        continue
      }
      if (record.calls.length && !isOffline) {
        if (!workspaces.has(source.root)) {
          let cwd = await conversationCwd(source, signal)
          if (cwd === undefined) {
            unavailable.add(source.path)
            const key = join(record.root, record.id)
            cwd = cached.get(record.path)?.cwd ?? pastWorkspaces.get(key) ?? null
          }
          workspaces.set(source.root, cwd)
        }
        record = { ...record, cwd: workspaces.get(source.root) ?? null }
      }
      if (unavailable.has(source.path)) {
        record = { ...record, failedRead: true }
      }
      current.set(record.path, record)
      if (record.database && hasDatedUsage(record)) {
        hasDatabase = true
      }
    }
    remaining.delete(id)
    progress(1)
    if (due()) {
      await saveProgress()
    }
  }

  const { owned, coverage } = conversationUsage(current.values(), signal)
  const reportTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const accumulator = aggregation.createAccumulator()
  // Only finalize after copies have supplied any missing model, time or reasoning.
  for (const { call, sessionId, cwd } of owned) {
    const timestamp = call.timestamp ?? call.trajectoryTimestamp
    if (!timestamp) {
      coverage.undated++
      continue
    }
    const event = attributeUsageEvent(
      {
        ...call,
        timestamp,
        sessionId,
        cwd,
        reasoningIncomplete: call.reasoningOutputTokens === null && call.outputTokens > 0,
        reasoningOutputTokens: call.reasoningOutputTokens ?? call.knownReasoning,
        totalTokens: call.inputTokens + call.outputTokens
      },
      resolver
    )
    if (event) {
      accumulator.add(event)
    }
  }
  const failedWslDistros = new Set<string>()
  for (const path of unavailable) {
    const wsl = openCodeWslPath(path)
    if (wsl) {
      failedWslDistros.add(wsl.distro.toLowerCase())
    }
  }
  return {
    ...accumulator.finalize(),
    reportTimeZone,
    failedWslDistros: [...failedWslDistros],
    sources: [...current.values()],
    coverage,
    incomplete: unavailable.size > 0,
    wslReadFailed: failedWslDistros.size > 0
  }
}
