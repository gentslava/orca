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

export function readingOrder(a: UsageReading, b: UsageReading) {
  return (
    (identity(a) ?? '').localeCompare(identity(b) ?? '') ||
    a.inputTokens - b.inputTokens ||
    a.cachedInputTokens - b.cachedInputTokens ||
    a.outputTokens - b.outputTokens ||
    (b.reasoningOutputTokens ?? -1) - (a.reasoningOutputTokens ?? -1)
  )
}

// Keep all identified attempts. Anonymous attempts are meaningful only as a list.
export function selectRetries(lists: Measurement[][]) {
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
    conflict: !agrees
  }
}
