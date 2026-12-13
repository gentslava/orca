import type { MeasuredCall, UsageReading } from './measured-calls'
import {
  bind,
  compatible,
  dated,
  identity,
  matchingIds,
  mirror,
  observe,
  rowOrder,
  selectStep,
  type Measurement
} from './response-measurement'
import { resolveLinkedIds, selectRetries, type RetryGroup } from './retry-measurements'

type Observation = ReturnType<typeof observe>

function classifyAttempts({ primary, attempts }: Observation) {
  if (!primary || !attempts.length) {
    return 'list'
  }
  // Link first. A same-size anonymous attempt must not displace an exact mirror.
  const copies = attempts.filter((value) => mirror(primary, value))
  const copy = copies.find((value) => identity(value) === identity(primary)) ?? copies[0]
  if (copy) {
    attempts.splice(attempts.indexOf(copy), 1)
    bind(primary, copy)
    return 'mirror'
  }
  const other = attempts[0]!.responseId
  return attempts.length === 1 && other && primary.responseId && other !== primary.responseId
    ? 'list'
    : 'summary'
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
  // A failed primary link still identifies which retry lists to reconcile.
  const rejected = new Map<MeasuredCall, Observation | null>()
  let conflict = resolveLinkedIds(items)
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
  const explicitlyDated = new Set<Measurement>()
  for (const { item, indices } of generations) {
    const linked = indices
      .flatMap((i) => steps.get(i) ?? [])
      .map((step) => rejected.get(step.row) ?? step)
    if (!item.row.primary && linked.length === 1) {
      attachRetries(item, linked[0]!)
    }
    const candidates = linked.flatMap((step) =>
      step.primary && !rejected.has(step.row) ? [step.primary] : []
    )
    const { target, ambiguous } = item.primary
      ? selectStep(item.primary, candidates)
      : { target: undefined, ambiguous: false }
    const time =
      item.row.timestamp ??
      target?.timestamp ??
      (target?.trajectoryTimestamp
        ? null
        : (linked.flatMap((step) => step.row.timestamp ?? []).sort()[0] ?? null))
    for (const reading of item.primary ? [item.primary, ...item.attempts] : item.attempts) {
      reading.timestamp ??= time
      reading.trajectoryTimestamp ??= target?.trajectoryTimestamp
    }
    if (!item.primary) {
      continue
    }
    conflict ||= ambiguous
    if (
      (ambiguous && (!target || linked.some((entry) => entry.attempts.length))) ||
      (!target && candidates.length && !identity(item.primary))
    ) {
      rejected.set(item.row, null)
      continue
    }
    if (
      item.row.timestamp &&
      target &&
      !explicitlyDated.has(target) &&
      mirror(target, item.primary)
    ) {
      target.timestamp = item.row.timestamp
      for (const retry of linked.find((step) => step.primary === target)?.attempts ?? []) {
        retry.timestamp = item.row.timestamp
      }
      explicitlyDated.add(target)
      explicitlyDated.add(item.primary)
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
        rejected.set(item.row, step)
      }
    } else if (bind(item.primary, target)) {
      step.primary = item.primary
      step.anchor = item.row
    } else {
      rejected.set(step.row, item)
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

export type Containment = { part: Measurement; parent: Measurement; reasoning: number | null }

function includedReadings(
  summaries: Summary[],
  named: Map<string, Measurement>,
  steps: Map<number, Observation>,
  stepOwners: Set<Measurement>,
  independent: Set<Measurement>
) {
  // Strictly smaller children are complete before their parent. Do not infer sums from attempts.
  const included: Containment[] = []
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
        included.push({ part, parent: owner, reasoning: attempt.reasoningOutputTokens })
        continue
      }
      if (attempt.responseId) {
        // A standalone reading may exist only in another copy of the conversation.
        included.push({ part: attempt, parent: owner, reasoning: attempt.reasoningOutputTokens })
      } else {
        owner.knownReasoning = Math.max(owner.knownReasoning, attempt.reasoningOutputTokens ?? 0)
      }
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
  const retries = new Map<Measurement | MeasuredCall, RetryGroup>()
  const summaries: Summary[] = []
  // Accept primary readings before registering any independent retries.
  const observations = items.map((item) => ({ item, evidence: classifyAttempts(item) }))
  const owners = new Map<MeasuredCall, Measurement>()
  for (const { item } of observations) {
    const owner = item.primary && !rejected.has(item.row) && record(item.primary)
    if (owner) {
      owners.set(item.row, owner)
      if (item.row.kind === 'step') {
        stepOwners.add(owner)
      }
    }
  }
  for (const { item, evidence } of observations) {
    const { primary, attempts } = item
    const origin = primary ? item.row : item.anchor
    const owner = owners.get(origin)
    const accepted = owner && events.has(owner)
    let usable =
      primary && !accepted && evidence !== 'mirror' ? attempts.filter(identity) : attempts
    if (evidence === 'summary' && primary) {
      conflict = true
      if (accepted) {
        summaries.push({ owner, item })
      }
      usable = attempts.filter(
        (attempt) => identity(attempt) && !fits(accepted ? owner : primary, attempt)
      )
    }
    if (usable.length) {
      const anchor = rejected.get(origin)?.row ?? origin
      const id = primary && identity(primary)
      const key = accepted
        ? owner
        : ((id ? named.get(id) : undefined) ?? owners.get(anchor) ?? anchor)
      const group: RetryGroup = retries.get(key) ?? { lists: [], partial: [] }
      const bucket = evidence === 'summary' ? group.partial : group.lists
      bucket.push(usable)
      retries.set(key, group)
    }
  }
  for (const [owner, group] of retries) {
    const selected = selectRetries(group)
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
  return { events: [...events], included, independent, conflict }
}
