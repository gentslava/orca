import type { MeasuredCall, UsageReading } from './measured-calls'

export type Measurement = UsageReading & {
  trajectoryTimestamp?: string
  model: string | null
  timestamp: string | null
  knownReasoning: number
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

export function mirror(primary: UsageReading, attempt: UsageReading) {
  if (!compatible(primary, attempt)) {
    return false
  }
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

export function readingOrder(a: UsageReading, b: UsageReading) {
  return (
    (identity(a) ?? '').localeCompare(identity(b) ?? '') ||
    a.inputTokens - b.inputTokens ||
    a.cachedInputTokens - b.cachedInputTokens ||
    a.outputTokens - b.outputTokens ||
    (b.reasoningOutputTokens ?? -1) - (a.reasoningOutputTokens ?? -1)
  )
}
