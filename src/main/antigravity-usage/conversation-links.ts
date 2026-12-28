import { basename, dirname } from 'node:path'
import { ANTIGRAVITY_USAGE_ROOTS } from '../../shared/agent-session/lifecycle/provider-handles/antigravity-session-origin'
import type { CachedConversation, Source } from './conversation-sources'
import { measureConversation, type SummaryClaim } from './conversation-measurements'
import { compatible, dated, supplement, type Measurement } from './response-measurement'
import { coveredReadings } from './summary-coverage'

// Follow the references themselves. A fork need not list every ancestor.
function orderConversations(sources: Iterable<CachedConversation>) {
  const groups = Map.groupBy(sources, (record) => record.id)
  const ordered: { sessionId: string; records: CachedConversation[] }[] = []
  const visited = new Set<string>()
  const stack = [...groups.keys()]
    .sort()
    .toReversed()
    .map((sessionId) => ({ sessionId, emit: false }))
  for (let item = stack.pop(); item; item = stack.pop()) {
    const { sessionId, emit } = item
    const records = groups.get(sessionId)
    if (!records) {
      continue
    }
    if (emit) {
      ordered.push({ sessionId, records: records.sort((a, b) => a.path.localeCompare(b.path)) })
    } else if (!visited.has(sessionId)) {
      visited.add(sessionId)
      stack.push({ sessionId, emit: true })
      const parents = new Set(records.flatMap((row) => row.ancestorIds))
      for (const parent of [...parents].sort().toReversed()) {
        stack.push({ sessionId: parent, emit: false })
      }
    }
  }
  return ordered
}

export function hasDatedUsage({ calls }: CachedConversation) {
  if (!calls.some(dated)) {
    return false
  }
  // A conflict can discard the only dated reading in a mixed snapshot.
  if (calls.every(dated)) {
    return true
  }
  return measureConversation(calls).events.some(dated)
}

function sourceDetails(source: CachedConversation, records: CachedConversation[]) {
  const cwd = source.cwd ?? records.find((r) => r.root === source.root && r.cwd)?.cwd
  const locations = new Set<string>()
  let conflict = false
  if (source.database) {
    const home = dirname(source.root)
    for (const other of records) {
      if (other === source || !other.database || !other.calls.length) {
        continue
      }
      if (!sameSnapshot(source, other)) {
        conflict = true
      } else if (
        !cwd &&
        other.cwd &&
        dirname(other.root) === home &&
        ANTIGRAVITY_USAGE_ROOTS.some((name) => name === basename(source.root)) &&
        ANTIGRAVITY_USAGE_ROOTS.some((name) => name === basename(other.root))
      ) {
        locations.add(other.cwd)
      }
    }
  }
  return { cwd: cwd ?? (locations.size === 1 ? locations.values().next().value! : null), conflict }
}

// Only a unique primary can supply missing metadata. Resolve chains from the top down.
function completeRetries(
  retries: Map<Measurement, Measurement | null>,
  owned: ReadonlyMap<Measurement, unknown>
) {
  const done = new Set<Measurement>()
  for (const retry of retries.keys()) {
    const path: Measurement[] = []
    let current: Measurement | null | undefined = retry
    while (current && owned.has(current) && !done.has(current)) {
      done.add(current)
      path.push(current)
      current = retries.get(current)
    }
    for (const child of path.toReversed()) {
      const parent = retries.get(child)
      if (parent && owned.has(parent)) {
        child.model ??= parent.model
        if (!dated(child)) {
          child.timestamp = parent.timestamp
          child.trajectoryTimestamp = parent.trajectoryTimestamp
        }
      }
    }
  }
}

export function conversationUsage(sources: Iterable<CachedConversation>, signal?: AbortSignal) {
  const coverage = { logSessions: 0, conflicts: 0, undated: 0 }
  const responses = new Map<string, Measurement>()
  const claims: (SummaryClaim & { sessionId: string })[] = []
  const stepOwners = new Set<Measurement>()
  const retries = new Map<Measurement, Measurement | null>()
  const owned = new Map<Measurement, { call: Measurement; sessionId: string; cwd: string | null }>()
  for (const { sessionId, records } of orderConversations(sources)) {
    signal?.throwIfAborted()
    const candidates = records
      .filter((r) => r.calls.length)
      .sort(
        (a, b) =>
          Number(b.database) - Number(a.database) ||
          Number(!!a.incomplete) - Number(!!b.incomplete) ||
          (a.database && b.database
            ? Math.max(b.mtimeMs, b.walMtimeMs) - Math.max(a.mtimeMs, a.walMtimeMs)
            : b.calls.length - a.calls.length) ||
          sourcePriority(a, b)
      )
    const source = candidates.find(hasDatedUsage) ?? candidates[0]
    if (!source) {
      continue
    }
    if (!source.database) {
      coverage.logSessions++
    }
    const result = measureConversation(source.calls)
    const { cwd, conflict: snapshotConflict } = sourceDetails(source, records)
    let conflict = result.conflict || snapshotConflict
    const accepted = new Map<Measurement, Measurement>()
    for (const call of result.events) {
      const id = call.responseId
      const prior = id && responses.get(id)
      if (prior) {
        if (supplement(prior, call)) {
          accepted.set(call, prior)
          continue
        }
        conflict = true
        if (dated(prior) || !dated(call)) {
          continue
        }
        // An undated conflicting meter cannot count or absorb other responses.
        owned.delete(prior)
      }
      if (id) {
        responses.set(id, call)
      }
      accepted.set(call, call)
      owned.set(call, { call, sessionId, cwd })
    }
    for (const step of result.stepOwners) {
      const owner = accepted.get(step)
      if (owner) {
        stepOwners.add(owner)
      }
    }
    for (const { retry, primary } of result.independent) {
      const child = accepted.get(retry)
      if (!child) {
        continue
      }
      const parent = (primary && accepted.get(primary)) ?? null
      retries.set(child, !retries.has(child) || retries.get(child) === parent ? parent : null)
    }
    for (const claim of result.claims) {
      const parent = accepted.get(claim.parent)
      if (parent) {
        claims.push({ ...claim, parent, sessionId })
      }
    }
    if (conflict) {
      coverage.conflicts++
    }
  }

  completeRetries(retries, owned)
  const resolved: { part: Measurement; parent: Measurement }[] = []
  const hints = new Map<Measurement, number | null>()
  for (const { attempt, parent, sessionId, linkedStep } of claims) {
    const origin = owned.get(parent)
    if (!origin) {
      continue
    }
    const child = responses.get(attempt.responseId!)
    const reasoning = attempt.reasoningOutputTokens
    if (!child) {
      if (parent.reasoningOutputTokens === null) {
        parent.knownReasoning = Math.max(parent.knownReasoning, reasoning ?? 0)
      }
      continue
    }
    if (!compatible(child, attempt)) {
      continue
    }
    // The ID can identify a reasoning count even when the meter must count separately.
    if (reasoning !== null) {
      hints.set(child, !hints.has(child) || hints.get(child) === reasoning ? reasoning : null)
    }
    const separateStep = stepOwners.has(child) && (stepOwners.has(parent) || !linkedStep)
    // A fork cannot reinterpret two meters recorded separately in the same earlier conversation.
    const separate =
      sessionId !== origin.sessionId && owned.get(child)?.sessionId === origin.sessionId
    if (!separate && !separateStep && !retries.has(child)) {
      resolved.push({ part: child, parent })
    }
  }
  const covered = coveredReadings(resolved, hints)
  return { owned: [...owned.values()].filter(({ call }) => !covered.has(call)), coverage }
}

export function sourcePriority(a: Source, b: Source) {
  const rank = (s: Source) =>
    s.database ? 0 : basename(s.path).startsWith('transcript_full') ? 1 : 2
  return rank(a) - rank(b) || a.path.localeCompare(b.path)
}

function sameSnapshot(a: CachedConversation, b: CachedConversation) {
  return (
    a.calls.length === b.calls.length &&
    a.calls.every((call, index) => JSON.stringify(call) === JSON.stringify(b.calls[index]))
  )
}
