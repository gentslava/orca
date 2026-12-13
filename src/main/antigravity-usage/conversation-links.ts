import { basename } from 'node:path'
import type { CachedConversation, Source } from './conversation-sources'
import { measureConversation } from './conversation-measurements'
import { supplement, type Measurement } from './response-measurement'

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

function dated(call: Pick<Measurement, 'timestamp' | 'trajectoryTimestamp'>) {
  return !!(call.timestamp || call.trajectoryTimestamp)
}

export function hasDatedUsage({ calls }: CachedConversation) {
  if (!calls.some(dated)) {
    return false
  }
  // A conflict can discard the only dated reading in a mixed snapshot.
  return calls.every(dated) || measureConversation(calls).events.some(dated)
}

export function conversationUsage(sources: Iterable<CachedConversation>, signal?: AbortSignal) {
  const coverage = { logSessions: 0, conflicts: 0, undated: 0 }
  const responses = new Map<string, { reading: Measurement; owner: Measurement }>()
  const owned: { call: Measurement; sessionId: string; cwd: string | null }[] = []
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
    function claim(reading: Measurement, owner: Measurement) {
      const id = reading.responseId
      const prior = id && responses.get(id)
      if (prior) {
        const lowerBound = reading.reasoningOutputTokens ?? reading.knownReasoning
        if (
          (prior.owner.reasoningOutputTokens !== null &&
            lowerBound > prior.owner.reasoningOutputTokens) ||
          !supplement(prior.reading, reading)
        ) {
          conflict = true
          return
        }
        prior.owner.knownReasoning = Math.max(prior.owner.knownReasoning, lowerBound)
        accepted.set(reading, prior.owner)
        return
      }
      if (id) {
        responses.set(id, { reading, owner })
      }
      accepted.set(reading, owner)
      if (reading === owner) {
        owned.push({ call: reading, sessionId, cwd })
      }
    }

    for (const call of result.events) {
      claim(call, call)
    }
    // Containment was built smallest first. Only a credited outer reading can cover a fork.
    for (const [part, container] of Array.from(result.included).toReversed()) {
      const owner = accepted.get(container)
      if (owner && dated(owner)) {
        claim(part, owner)
      }
    }
    if (conflict) {
      coverage.conflicts++
    }
  }

  return { owned, coverage }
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
