import type { MeasuredCall, UsageReading } from './measured-calls'
import {
  bind,
  compatible,
  dated,
  identity,
  matchingIds,
  measure,
  mirror,
  readingOrder,
  selectRetries,
  selectStep,
  type Measurement
} from './response-measurement'

function rowOrder(a: MeasuredCall, b: MeasuredCall) {
  return (
    Number(a.kind === 'generation') - Number(b.kind === 'generation') ||
    (a.index ?? Infinity) - (b.index ?? Infinity) ||
    (a.timestamp ?? '').localeCompare(b.timestamp ?? '') ||
    (a.primary?.responseId ?? '').localeCompare(b.primary?.responseId ?? '') ||
    JSON.stringify(a).localeCompare(JSON.stringify(b))
  )
}

function observe(row: MeasuredCall) {
  const attempts = row.attempts.map((value) => measure(row, value)).sort(readingOrder)
  const primary = row.primary
    ? measure(row, row.primary)
    : attempts.length === 1
      ? attempts.pop()!
      : null
  return { row, primary, attempts, anchor: row }
}

type Observation = ReturnType<typeof observe>

function separateAttempts({ primary, attempts }: Observation) {
  if (!primary || !attempts.length) {
    return true
  }
  // Link first. A same-size anonymous attempt must not displace an exact mirror.
  const copies = attempts.filter((value) => mirror(primary, value))
  const copy = copies.find((value) => identity(value) === identity(primary)) ?? copies[0]
  if (copy) {
    attempts.splice(attempts.indexOf(copy), 1)
    bind(primary, copy)
    return true
  }
  const other = attempts[0]!.responseId
  return attempts.length === 1 && !!other && !!primary.responseId && other !== primary.responseId
}

function attachRetries(item: Observation, target: Observation) {
  const { primary, attempts } = target
  // A singleton can still be the step's own reading inside a generation summary.
  if (
    item.primary &&
    primary &&
    (mirror(item.primary, primary) ||
      (attempts.length && !attempts.some((value) => mirror(primary, value))))
  ) {
    return
  }
  item.anchor = primary ? target.row : target.anchor
  if (item.primary) {
    item.attempts.push(item.primary)
    item.primary = null
  }
}

// Strong IDs stay distinct. Only an explicit step link can bind an anonymous copy.
function linkSteps(items: Observation[]) {
  const steps = new Map<number, Observation>()
  const rejected = new Set<Observation>()
  let conflict = false
  const generations: { item: Observation; indices: number[] }[] = []
  const singleGeneration = new Map<number, Observation | null>()
  for (const item of items) {
    if (item.row.kind === 'generation') {
      const indices = [...new Set(item.row.stepIndices)].sort((a, b) => a - b)
      generations.push({ item, indices })
      if (item.row.primary) {
        for (const i of indices) {
          singleGeneration.set(i, indices.length === 1 && !singleGeneration.has(i) ? item : null)
        }
      }
    }
    if (item.row.kind === 'step' && item.row.index !== undefined) {
      steps.set(item.row.index, item)
    }
  }
  for (const [i, generation] of singleGeneration) {
    const step = steps.get(i)
    if (generation && step && !step.row.primary) {
      attachRetries(step, generation)
    }
  }
  generations.sort(
    (a, b) =>
      Number(!!b.item.primary?.responseId) - Number(!!a.item.primary?.responseId) ||
      a.indices.length - b.indices.length
  )
  for (const { item, indices } of generations) {
    const linked = indices.flatMap((i) => steps.get(i) ?? [])
    const time = linked.flatMap((step) => step.row.timestamp ?? []).sort()[0]
    for (const value of [item.primary, ...item.attempts]) {
      if (value) {
        value.timestamp ??= time ?? null
      }
    }
    if (!item.row.primary && linked.length === 1) {
      attachRetries(item, linked[0]!)
    }
    if (!item.primary) {
      continue
    }
    const candidates = linked.flatMap((step) =>
      step.primary && !rejected.has(step) ? [step.primary] : []
    )
    const { target, ambiguous } = selectStep(item.primary, candidates)
    conflict ||= ambiguous
    if (
      (ambiguous && (!target || linked.some((entry) => entry.attempts.length))) ||
      (!target && candidates.length && !identity(item.primary))
    ) {
      rejected.add(item)
      continue
    }
    if (!target || (item.primary.responseId && target.responseId)) {
      continue
    }
    if (!matchingIds(item.primary, target)) {
      conflict = true
      continue
    }
    const step = linked.find((entry) => entry.primary === target)!
    if (!item.primary.responseId && (target.responseId || step.anchor !== step.row)) {
      if (bind(target, item.primary)) {
        item.primary = target
      } else {
        rejected.add(item)
      }
    } else if (bind(item.primary, target)) {
      step.primary = item.primary
      step.anchor = item.row
    } else {
      rejected.add(step)
    }
  }
  return { steps, rejected, conflict }
}

export function total(value: UsageReading) {
  return value.inputTokens + value.outputTokens
}

function fits(parent: Measurement, part: Measurement) {
  return (
    total(part) < total(parent) &&
    (parent.reasoningOutputTokens === null ||
      (part.reasoningOutputTokens ?? 0) <= parent.reasoningOutputTokens) &&
    part.outputTokens <= parent.outputTokens &&
    part.cachedInputTokens <= parent.cachedInputTokens &&
    part.inputTokens - part.cachedInputTokens <= parent.inputTokens - parent.cachedInputTokens
  )
}

type Summary = { owner: Measurement; item: Observation }

function includedReadings(
  summaries: Summary[],
  named: Map<string, Measurement>,
  steps: Map<number, Observation>,
  stepOwners: Set<Measurement>,
  independent: Set<Measurement>
) {
  // Strictly smaller children are complete before their parent. Do not infer sums from attempts.
  const included: [Measurement, Measurement][] = []
  for (const { owner, item } of summaries.sort((a, b) => total(a.owner) - total(b.owner))) {
    if (!item.attempts.every((attempt) => fits(owner, attempt))) {
      continue
    }
    const linked = new Set(item.row.stepIndices?.map((i) => steps.get(i)?.primary?.responseId))
    for (const attempt of item.attempts) {
      const part = attempt.responseId && named.get(`response:${attempt.responseId}`)
      if (part) {
        if (!compatible(part, attempt) || independent.has(part)) {
          continue
        }
        if (
          owner.reasoningOutputTokens !== null &&
          (part.reasoningOutputTokens ?? part.knownReasoning) > owner.reasoningOutputTokens
        ) {
          continue
        }
        if (stepOwners.has(part) && (stepOwners.has(owner) || !linked.has(part.responseId))) {
          continue
        }
        included.push([part, owner])
        part.reasoningOutputTokens ??= attempt.reasoningOutputTokens
        continue
      }
      owner.knownReasoning = Math.max(
        owner.knownReasoning,
        attempt.reasoningOutputTokens ?? attempt.knownReasoning
      )
    }
  }
  return included
}

export function measureConversation(calls: MeasuredCall[]) {
  const items = calls.toSorted(rowOrder).map(observe)
  const { steps, rejected, conflict: linkConflict } = linkSteps(items)
  const named = new Map<string, Measurement>()
  const events = new Set<Measurement>()
  let conflict = linkConflict || rejected.size > 0

  function record(value: Measurement) {
    let id = identity(value)
    let prior = id && named.get(id)
    if (prior && !matchingIds(prior, value)) {
      conflict = true
      id = JSON.stringify([id, value.messageId])
      prior = named.get(id)
    }
    if (prior) {
      if (bind(prior, value)) {
        return prior
      }
      conflict = true
      if (dated(prior) || !dated(value)) {
        return null
      }
      events.delete(prior)
    }
    if (id) {
      named.set(id, value)
    }
    events.add(value)
    return value
  }

  const stepOwners = new Set<Measurement>()
  const independent = new Set<Measurement>()
  const retries = new Map<Measurement | MeasuredCall, Measurement[][]>()
  const summaries: Summary[] = []
  // Accept primary readings before registering any independent retries.
  const observations = items.map((item) => ({ item, separate: separateAttempts(item) }))
  const owners = new Map<MeasuredCall, Measurement>()
  for (const { item } of observations) {
    const owner = item.primary && !rejected.has(item) && record(item.primary)
    if (owner) {
      owners.set(item.row, owner)
      if (item.row.kind === 'step') {
        stepOwners.add(owner)
      }
    }
  }
  for (const { item, separate } of observations) {
    const { primary, attempts } = item
    const owner = owners.get(primary ? item.row : item.anchor)
    const accepted = owner && events.has(owner)
    if (!separate) {
      conflict = true
      if (accepted) {
        summaries.push({ owner, item })
      }
      continue
    }
    const usable = primary && !accepted ? attempts.filter(identity) : attempts
    if (usable.length) {
      const key = accepted ? owner : item.anchor
      const lists = retries.get(key) ?? []
      lists.push(usable)
      retries.set(key, lists)
    }
  }
  for (const [owner, lists] of retries) {
    const selected = selectRetries(lists)
    conflict ||= selected.conflict
    for (const retry of selected.readings) {
      retry.timestamp ??= owner.timestamp
      retry.model ??= owner.model
      const event = record(retry)
      if (event) {
        independent.add(event)
      }
    }
  }

  const included = includedReadings(
    summaries.filter(({ owner }) => events.has(owner)),
    named,
    steps,
    stepOwners,
    independent
  )
  return { events: [...events], included, conflict }
}
