import { basename } from 'node:path'
import type { CachedConversation, Source } from './conversation-sources'
import { measureConversation, total, type Containment } from './conversation-measurements'
import { dated, supplement, type Measurement } from './response-measurement'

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
    // Only a response first seen here can be absorbed by this conversation's own summary.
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
    for (const { part, parent, reasoning } of result.included) {
      const owner = accepted.get(parent)
      if (owner && accepted.get(part) === part) {
        links.push({ part, parent: owner, reasoning })
      }
    }
    if (conflict) {
      coverage.conflicts++
    }
  }

  const covered = coveredReadings(
    links.filter(({ part, parent }) => owned.has(part) && owned.has(parent))
  )
  return { owned: [...owned.values()].filter(({ call }) => !covered.has(call)), coverage }
}

// A reading can reach a dated ancestor only if every summary on the path has room for its reasoning.
function coveredReadings(links: Containment[]) {
  const parents = Map.groupBy(links, (link) => link.part)
  const hints = new Map<Measurement, number>()
  for (const [part, group] of parents) {
    if (part.reasoningOutputTokens === null) {
      const counts = new Set(group.flatMap(({ reasoning }) => reasoning ?? []))
      if (counts.size === 1) {
        hints.set(part, counts.values().next().value!)
      }
    }
  }
  const parts = [...parents.keys()].sort((a, b) => total(a) - total(b))
  const limits = new Map<Measurement, number>()
  const capacity = (call: Measurement) =>
    limits.get(call) ?? (dated(call) ? (call.reasoningOutputTokens ?? call.outputTokens) : -1)
  for (const part of parts.toReversed()) {
    if (dated(part)) {
      continue
    }
    let limit = -1
    for (const { parent } of parents.get(part)!) {
      limit = Math.max(limit, capacity(parent))
    }
    const minimum =
      part.reasoningOutputTokens ?? Math.max(part.knownReasoning, hints.get(part) ?? 0)
    limits.set(
      part,
      minimum > limit ? -1 : Math.min(limit, part.reasoningOutputTokens ?? part.outputTokens)
    )
  }

  // Smaller readings settle first. Only the selected parent inherits the lower bound.
  const covered = new Set<Measurement>()
  for (const part of parts) {
    // A summary copy cannot override a stronger bound from an assigned child.
    const hint = hints.get(part)
    if (hint !== undefined) {
      supplement(part, { ...part, reasoningOutputTokens: hint })
    }
    const known = part.reasoningOutputTokens ?? part.knownReasoning
    let selected: Measurement | undefined
    for (const { parent } of parents.get(part)!) {
      if (capacity(parent) < known) {
        continue
      }
      if (!selected || preferSummary(parent, selected)) {
        selected = parent
      }
    }
    if (selected) {
      selected.knownReasoning = Math.max(selected.knownReasoning, known)
      covered.add(part)
    }
  }
  return covered
}

function preferSummary(candidate: Measurement, current: Measurement) {
  if (candidate.reasoningOutputTokens !== null) {
    return current.reasoningOutputTokens === null || total(candidate) < total(current)
  }
  return current.reasoningOutputTokens === null && total(candidate) > total(current)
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
