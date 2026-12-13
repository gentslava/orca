import type { MeasuredCall, UsageReading } from './measured-calls'

export type Measurement = UsageReading & {
  trajectoryTimestamp?: string
  model: string | null
  timestamp: string | null
  knownReasoning: number
}

export function dated(call: Pick<Measurement, 'timestamp' | 'trajectoryTimestamp'>) {
  return !!(call.timestamp || call.trajectoryTimestamp)
}

export function compatible(a: UsageReading, b: UsageReading) {
  return (
    a.inputTokens === b.inputTokens &&
    a.cachedInputTokens === b.cachedInputTokens &&
    a.outputTokens === b.outputTokens &&
    (a.reasoningOutputTokens === null ||
      b.reasoningOutputTokens === null ||
      a.reasoningOutputTokens === b.reasoningOutputTokens)
  )
}

export function matchingIds(primary: UsageReading, attempt: UsageReading) {
  if (primary.responseId && attempt.responseId) {
    return primary.responseId === attempt.responseId
  }
  return compatibleMessages(primary, attempt)
}

function compatibleMessages(primary: UsageReading, attempt: UsageReading) {
  return (
    (!primary.messageId || !attempt.messageId || primary.messageId === attempt.messageId) &&
    (!primary.providerMessageId ||
      !attempt.providerMessageId ||
      primary.providerMessageId === attempt.providerMessageId)
  )
}

export function mirror(primary: UsageReading, attempt: UsageReading) {
  return compatible(primary, attempt) && matchingIds(primary, attempt)
}

export function identity(reading: UsageReading) {
  if (reading.responseId) {
    return `response:${reading.responseId}`
  }
  if (reading.providerMessageId) {
    return `provider:${reading.providerMessageId}`
  }
  if (reading.messageId) {
    return `message:${reading.messageId}`
  }
  return null
}

export function selectStep(primary: Measurement, candidates: Measurement[]) {
  if (candidates.length < 2) {
    return { target: candidates[0], ambiguous: false }
  }
  const exact =
    primary.responseId && candidates.find((step) => step.responseId === primary.responseId)
  if (exact) {
    return { target: exact, ambiguous: false }
  }
  const matches = candidates.filter((step) => mirror(primary, step))
  const shared = matches.filter(
    (step) =>
      (primary.providerMessageId && primary.providerMessageId === step.providerMessageId) ||
      (primary.messageId && primary.messageId === step.messageId)
  )
  const choices = shared.length ? shared : matches
  const target = choices[0]
  if (!target) {
    return { target, ambiguous: false }
  }
  const id = identity(target)
  const ambiguous = choices.some(
    (step) => step !== target && (!id || identity(step) !== id || !matchingIds(step, target))
  )
  // A named copy may replace one interchangeable meter without absorbing the others.
  const interchangeable =
    primary.responseId &&
    choices.every(
      (step) =>
        !identity(step) &&
        step.model === target.model &&
        step.timestamp === target.timestamp &&
        step.trajectoryTimestamp === target.trajectoryTimestamp &&
        step.reasoningOutputTokens === target.reasoningOutputTokens
    )
  return { target: ambiguous && !interchangeable ? undefined : target, ambiguous }
}

export function measure(row: MeasuredCall, value: UsageReading): Measurement {
  return {
    ...value,
    model: row.model,
    timestamp: row.timestamp,
    trajectoryTimestamp: row.trajectoryTimestamp,
    knownReasoning: 0
  }
}

export function supplement(target: Measurement, copy: Measurement) {
  const known = Math.max(target.knownReasoning, copy.knownReasoning)
  const reasoning = target.reasoningOutputTokens ?? copy.reasoningOutputTokens
  if (!compatible(target, copy) || (reasoning !== null && reasoning < known)) {
    return false
  }
  target.model ??= copy.model
  target.timestamp ??= copy.timestamp
  target.trajectoryTimestamp ??= copy.trajectoryTimestamp
  target.reasoningOutputTokens = reasoning
  target.knownReasoning = known
  return true
}

export function bind(target: Measurement, copy: Measurement) {
  if (!matchingIds(target, copy) || !supplement(target, copy)) {
    return false
  }
  target.responseId ??= copy.responseId
  target.providerMessageId ??= copy.providerMessageId
  target.messageId ??= copy.messageId
  return true
}

export function observe(row: MeasuredCall) {
  const attempts = row.attempts.map((value) => measure(row, value)).sort(readingOrder)
  const primary = row.primary
    ? measure(row, row.primary)
    : attempts.length === 1
      ? attempts.pop()!
      : null
  return { row, primary, attempts, anchor: row }
}

export function rowOrder(a: MeasuredCall, b: MeasuredCall) {
  return (
    Number(a.kind === 'generation') - Number(b.kind === 'generation') ||
    (a.index ?? Infinity) - (b.index ?? Infinity) ||
    (a.timestamp ?? '').localeCompare(b.timestamp ?? '') ||
    (a.primary?.responseId ?? '').localeCompare(b.primary?.responseId ?? '') ||
    JSON.stringify(a).localeCompare(JSON.stringify(b))
  )
}

export function readingOrder(a: UsageReading, b: UsageReading) {
  return (
    (identity(a) ?? '').localeCompare(identity(b) ?? '') ||
    a.inputTokens - b.inputTokens ||
    a.cachedInputTokens - b.cachedInputTokens ||
    a.outputTokens - b.outputTokens ||
    (b.reasoningOutputTokens ?? -1) - (a.reasoningOutputTokens ?? -1)
  )
}

function retryKeys(value: Measurement) {
  const keys: string[] = []
  if (value.responseId) {
    keys.push(`response:${value.responseId}`)
  }
  if (value.providerMessageId) {
    keys.push(`provider:${value.providerMessageId}`)
  }
  if (value.messageId) {
    keys.push(`message:${value.messageId}`)
  }
  return keys
}

// Validate every connected copy before promoting any weak ID, regardless of list order.
function resolveRetryIds(lists: Measurement[][]) {
  if (!lists.some((list) => list.some((value) => !value.responseId && identity(value)))) {
    return false
  }
  type Copy = { retry: Measurement; list: Measurement[] }
  const aliases = new Map<string, Copy[]>()
  const weak: Copy[] = []
  for (const list of lists) {
    for (const retry of list) {
      const copy = { retry, list }
      if (!retry.responseId && identity(retry)) {
        weak.push(copy)
      }
      for (const key of retryKeys(retry)) {
        const copies = aliases.get(key) ?? []
        copies.push(copy)
        aliases.set(key, copies)
      }
    }
  }
  let conflict = false
  for (const first of weak) {
    if (!aliases.has(identity(first.retry)!)) {
      continue
    }
    const group = new Set([first])
    const merged = { ...first.retry }
    const seen = new Map<Measurement[], string>()
    let valid = true
    for (const { retry, list } of group) {
      for (const key of retryKeys(retry)) {
        for (const peer of aliases.get(key) ?? []) {
          group.add(peer)
        }
        aliases.delete(key)
      }
      const id = identity(retry)!
      valid &&=
        (!seen.has(list) || seen.get(list) === id) &&
        compatibleMessages(merged, retry) &&
        bind(merged, retry)
      seen.set(list, id)
    }
    if (seen.size < 2) {
      continue
    }
    if (!valid) {
      conflict = true
      continue
    }
    for (const { retry } of group) {
      bind(retry, merged)
    }
  }
  return conflict
}

export type RetryGroup = { lists: Measurement[][]; partial: Measurement[][] }

// A partial summary can identify a retry, but says nothing about the anonymous list.
export function selectRetries({ lists, partial }: RetryGroup) {
  const all = partial.length ? lists.concat(partial) : lists
  if (all.length === 1) {
    return { readings: all[0]!, conflict: false }
  }
  const conflict = resolveRetryIds(all)
  const identified = partial.flat()
  if (!lists.length) {
    return { readings: identified, conflict }
  }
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
    if (anonymous === reference) {
      continue
    }
    if (
      anonymous.length !== reference.length ||
      !anonymous.every((value, i) => compatible(reference[i]!, value))
    ) {
      agrees = false
      continue
    }
    anonymous.forEach((value, i) => supplement(reference[i]!, value))
  }
  // Without a complete copy or agreement, the unnamed entries may already have IDs elsewhere.
  return {
    readings: identified.concat(agrees || complete ? reference : []),
    conflict: conflict || !agrees
  }
}
