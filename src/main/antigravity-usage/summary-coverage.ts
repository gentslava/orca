import { total, type Containment } from './conversation-measurements'
import { dated, type Measurement } from './response-measurement'

type Usage = {
  fresh: number
  cached: number
  output: number
  reasoning: number
  other: number
}

const empty: Usage = { fresh: 0, cached: 0, output: 0, reasoning: 0, other: 0 }

function bounds(part: Measurement, children = empty, hint?: number) {
  const known = Math.max(part.knownReasoning, children.reasoning)
  const exact =
    part.reasoningOutputTokens ??
    (hint !== undefined && hint >= known && hint <= part.outputTokens - children.other
      ? hint
      : null)
  return {
    exact,
    reasoning: exact ?? known,
    other: exact === null ? children.other : part.outputTokens - exact
  }
}

// Only direct children consume space. A nested summary already includes its own children.
function reserve(
  parent: Measurement,
  used: Usage,
  part: Measurement,
  reasoning: number,
  other: number
) {
  const next = {
    fresh: used.fresh + (part.inputTokens - part.cachedInputTokens),
    cached: used.cached + part.cachedInputTokens,
    output: used.output + part.outputTokens,
    reasoning: used.reasoning + reasoning,
    other: used.other + other
  }
  const minimum = parent.reasoningOutputTokens ?? Math.max(parent.knownReasoning, next.reasoning)
  if (
    next.fresh > parent.inputTokens - parent.cachedInputTokens ||
    next.cached > parent.cachedInputTokens ||
    next.output > parent.outputTokens ||
    next.reasoning > minimum ||
    next.other > parent.outputTokens - minimum
  ) {
    return null
  }
  return next
}

function preferSummary(candidate: Measurement, current: Measurement) {
  if (candidate.reasoningOutputTokens !== null) {
    return current.reasoningOutputTokens === null || total(candidate) < total(current)
  }
  return current.reasoningOutputTokens === null && total(candidate) > total(current)
}

export function coveredReadings(links: Containment[]) {
  const parents = Map.groupBy(links, (link) => link.part)
  const hints = new Map<Measurement, number>()
  for (const [part, group] of parents) {
    const counts = new Set(group.flatMap(({ reasoning }) => reasoning ?? []))
    if (counts.size === 1) {
      hints.set(part, counts.values().next().value!)
    }
  }
  const parts = [...parents.keys()].sort(
    (a, b) => total(a) - total(b) || a.responseId!.localeCompare(b.responseId!)
  )
  const blocked = new Set<Measurement>()
  for (;;) {
    const reachable = new Set<Measurement>()
    for (const part of parts.toReversed()) {
      if (
        !blocked.has(part) &&
        parents.get(part)!.some(({ parent }) => dated(parent) || reachable.has(parent))
      ) {
        reachable.add(part)
      }
    }
    const used = new Map<Measurement, Usage>()
    const covered = new Set<Measurement>()
    for (const part of parts) {
      const { reasoning, other } = bounds(part, used.get(part), hints.get(part))
      let selected: { parent: Measurement; usage: Usage } | undefined
      for (const { parent } of parents.get(part)!) {
        if (!dated(parent) && !reachable.has(parent)) {
          continue
        }
        const usage = reserve(parent, used.get(parent) ?? empty, part, reasoning, other)
        if (usage && (!selected || preferSummary(parent, selected.parent))) {
          selected = { parent, usage }
        }
      }
      if (selected) {
        used.set(selected.parent, selected.usage)
        covered.add(part)
      }
    }
    // A sibling can exhaust the last path to a dated report. Release that path and try alternatives.
    const stranded = [...used.keys()].filter((parent) => !dated(parent) && !covered.has(parent))
    if (stranded.length) {
      for (const parent of stranded) {
        blocked.add(parent)
      }
      continue
    }
    for (const part of new Set([...parts, ...used.keys()])) {
      const { exact, reasoning } = bounds(part, used.get(part), hints.get(part))
      part.reasoningOutputTokens = exact
      part.knownReasoning = reasoning
    }
    return covered
  }
}
