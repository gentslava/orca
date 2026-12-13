import { basename } from 'node:path'
import type { CachedConversation, Source } from './conversation-sources'
import { measureConversation, type Containment } from './conversation-measurements'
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

export function conversationUsage(sources: Iterable<CachedConversation>, signal?: AbortSignal) {
  const coverage = { logSessions: 0, conflicts: 0, undated: 0 }
  const responses = new Map<string, Measurement>()
  const links: Containment[] = []
  const independent = new Set<Measurement>()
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
    const cwd = source.cwd ?? records.find((r) => r.root === source.root && r.cwd)?.cwd ?? null
    let conflict =
      result.conflict ||
      (source.database &&
        candidates.some((r) => r !== source && r.database && !sameSnapshot(source, r)))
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
    // A later copy can identify an earlier reading as an independent retry.
    for (const retry of result.independent) {
      const owner = accepted.get(retry)
      if (owner) {
        independent.add(owner)
      }
    }
    for (const { part, parent, reasoning } of result.included) {
      const owner = accepted.get(parent)
      // A fork can supply either endpoint, but cannot reinterpret two previously owned readings.
      if (owner && (owner === parent || accepted.get(part) === part)) {
        links.push({ part, parent: owner, reasoning })
      }
    }
    if (conflict) {
      coverage.conflicts++
    }
  }

  const resolved: Containment[] = []
  for (const { part, parent, reasoning } of links) {
    if (!owned.has(parent)) {
      continue
    }
    const child = responses.get(part.responseId!)
    if (!child) {
      // A list entry without an independent meter only establishes a lower bound.
      if (parent.reasoningOutputTokens === null) {
        parent.knownReasoning = Math.max(parent.knownReasoning, reasoning ?? 0)
      }
    } else if (compatible(child, part) && !independent.has(child)) {
      resolved.push({ part: child, parent, reasoning })
    }
  }
  const covered = coveredReadings(resolved)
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
