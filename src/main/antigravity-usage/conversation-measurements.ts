import type { MeasuredCall, UsageReading } from './measured-calls'
import {
  compatible,
  identity,
  measure,
  mirror,
  readingOrder,
  supplement,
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
    primary.responseId ??= copy.responseId
    primary.providerMessageId ??= copy.providerMessageId
    primary.messageId ??= copy.messageId
    supplement(primary, copy)
    return true
  }
  const other = attempts[0]!.responseId
  return attempts.length === 1 && !!other && !!primary.responseId && other !== primary.responseId
}

// Keep all identified attempts. Anonymous attempts are meaningful only as a list.
function selectRetries(lists: Measurement[][]) {
  if (lists.length === 1) {
    return { readings: lists[0]!, conflict: false }
  }
  const identified: Measurement[] = []
  const ids = new Set<string>()
  const copies = lists.map((list) => {
    const local = new Set<string>()
    const anonymous: Measurement[] = []
    for (const retry of list) {
      const id = identity(retry)
      if (id) {
        ids.add(id)
        local.add(id)
        identified.push(retry)
      } else {
        anonymous.push(retry)
      }
    }
    return { count: local.size, anonymous }
  })
  const complete = copies.find((copy) => copy.count === ids.size)
  const reference = (complete ?? copies[0]!).anonymous
  let agrees = true
  for (const { anonymous } of copies) {
    if (anonymous.length !== reference.length) {
      agrees = false
      continue
    }
    for (const [i, value] of anonymous.entries()) {
      if (!supplement(reference[i]!, value)) {
        agrees = false
      }
    }
  }
  // Without a complete copy or agreement, the unnamed entries may already have IDs elsewhere.
  return {
    readings: identified.concat(agrees || complete ? reference : []),
    conflict: !agrees
  }
}

// Strong IDs stay distinct. Only an explicit step link can bind an anonymous copy.
function linkSteps(items: Observation[]) {
  const steps = new Map<number, Observation>()
  const rejected = new Set<Observation>()
  const generations: Observation[] = []
  for (const item of items) {
    if (item.row.kind === 'generation') {
      generations.push(item)
    }
    if (item.row.kind === 'step' && item.row.index !== undefined) {
      steps.set(item.row.index, item)
    }
  }
  generations.sort((a, b) => Number(!!b.primary?.responseId) - Number(!!a.primary?.responseId))
  for (const item of generations) {
    const linked = [...new Set(item.row.stepIndices)].flatMap((i) => steps.get(i) ?? [])
    const time = linked.flatMap((step) => step.row.timestamp ?? []).sort()[0]
    for (const value of [item.primary, ...item.attempts]) {
      if (value) {
        value.timestamp ??= time ?? null
      }
    }
    if (!item.primary) {
      if (linked.length === 1) {
        item.anchor = linked[0]!.anchor
      }
      continue
    }
    if (!item.primary.responseId) {
      const named = linked.flatMap((step) => (step.primary?.responseId ? [step.primary] : []))
      const target = named[0] ?? linked.find((step) => step.anchor !== step.row)?.primary
      if (target) {
        if (
          named.some((value) => value.responseId !== target.responseId) ||
          !supplement(target, item.primary)
        ) {
          rejected.add(item)
          continue
        }
        item.primary = target
      }
    }
    for (const step of linked) {
      if (!step.primary || step.primary.responseId || rejected.has(step)) {
        continue
      }
      if (!supplement(item.primary, step.primary)) {
        rejected.add(step)
        continue
      }
      step.primary = item.primary
      step.anchor = item.row
    }
  }
  return { steps, rejected }
}

function total(value: UsageReading) {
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
  const included = new Map<Measurement, Measurement>()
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
        if (
          !owner.timestamp &&
          !owner.trajectoryTimestamp &&
          (part.timestamp || part.trajectoryTimestamp)
        ) {
          continue
        }
        if (!included.has(part)) {
          included.set(part, owner)
        }
        supplement(attempt, part)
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
  const { steps, rejected } = linkSteps(items)
  const named = new Map<string, Measurement>()
  const events = new Set<Measurement>()
  let conflict = rejected.size > 0

  function record(value: Measurement) {
    const id = identity(value)
    const prior = id && named.get(id)
    if (prior) {
      if (!supplement(prior, value)) {
        conflict = true
      }
      return prior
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
  for (const { item, separate } of observations) {
    const { primary, attempts } = item
    const owner = primary && !rejected.has(item) ? record(primary) : null
    if (owner && item.row.kind === 'step') {
      stepOwners.add(owner)
    }
    if (!separate) {
      conflict = true
      if (owner && primary && compatible(owner, primary)) {
        summaries.push({ owner, item })
      }
      continue
    }
    const usable = rejected.has(item) ? attempts.filter(identity) : attempts
    if (usable.length) {
      const key = owner ?? item.anchor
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
      independent.add(record(retry))
    }
  }

  const included = includedReadings(summaries, named, steps, stepOwners, independent)
  return { events: [...events].filter((event) => !included.has(event)), included, conflict }
}
