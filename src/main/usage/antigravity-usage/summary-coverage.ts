import { total } from './conversation-measurements'
import { dated, type Measurement } from './response-measurement'

type Usage = {
  fresh: number
  cached: number
  output: number
  reasoning: number
  other: number
}

const empty: Usage = { fresh: 0, cached: 0, output: 0, reasoning: 0, other: 0 }

function bounds(part: Measurement, children = empty, hint?: number | null) {
  const known = Math.max(part.knownReasoning, children.reasoning)
  const exact =
    part.reasoningOutputTokens ??
    (hint != null && hint >= known && hint <= part.outputTokens - children.other ? hint : null)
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

type Containment = { part: Measurement; parent: Measurement }
type Hints = Map<Measurement, number | null>

function allocate(
  parts: Measurement[],
  parents: Map<Measurement, Containment[]>,
  hints: Hints,
  prefer: typeof preferSummary
) {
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
    let explained = 0
    const covered = new Set<Measurement>()
    for (const part of parts) {
      const { reasoning, other } = bounds(part, used.get(part), hints.get(part))
      let selected: { parent: Measurement; usage: Usage } | undefined
      for (const { parent } of parents.get(part)!) {
        if (!dated(parent) && !reachable.has(parent)) {
          continue
        }
        const usage = reserve(parent, used.get(parent) ?? empty, part, reasoning, other)
        if (usage && (!selected || prefer(parent, selected.parent))) {
          selected = { parent, usage }
        }
      }
      if (selected) {
        used.set(selected.parent, selected.usage)
        covered.add(part)
        if (dated(part)) {
          explained += total(part)
        }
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
    return { covered, used, explained }
  }
}

// Competing summaries in an unrelated conversation must not influence the choice.
function* components(links: Containment[]) {
  const neighbors = new Map<Measurement, Measurement[]>()
  function add(a: Measurement, b: Measurement) {
    const entries = neighbors.get(a) ?? []
    entries.push(b)
    neighbors.set(a, entries)
  }
  for (const { part, parent } of links) {
    add(part, parent)
    add(parent, part)
  }
  for (const node of neighbors.keys()) {
    const group = new Set([node])
    for (const member of group) {
      for (const next of neighbors.get(member)!) {
        group.add(next)
      }
      neighbors.delete(member)
    }
    yield group
  }
}

export function coveredReadings(links: Containment[], hints: Hints) {
  const parents = Map.groupBy(links, (link) => link.part)
  const covered = new Set<Measurement>()
  for (const group of components(links)) {
    const parts = [...group]
      .filter((part) => parents.has(part))
      .sort((a, b) => total(a) - total(b) || a.responseId!.localeCompare(b.responseId!))
    let plan = allocate(parts, parents, hints, preferSummary)
    // A flattened copy can name a grandchild directly. Try the inner summary first too.
    if (
      parts.some((part) => !plan.covered.has(part) && dated(part)) &&
      parts.some((part) => parents.get(part)!.length > 1)
    ) {
      const nested = allocate(parts, parents, hints, (a, b) => total(a) < total(b))
      if (nested.explained > plan.explained) {
        plan = nested
      }
    }
    for (const part of group) {
      if (plan.covered.has(part)) {
        covered.add(part)
      }
      const { exact, reasoning } = bounds(part, plan.used.get(part), hints.get(part))
      part.reasoningOutputTokens = exact
      part.knownReasoning = reasoning
      hints.delete(part)
    }
  }
  for (const [part, hint] of hints) {
    part.reasoningOutputTokens = bounds(part, empty, hint).exact
  }
  return covered
}
