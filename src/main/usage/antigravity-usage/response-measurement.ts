import type {
  MeasuredCall,
  UsageReading
} from '../../ai-vault/scanners/antigravity/usage/measured-calls'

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

export function compatibleMessages(primary: UsageReading, attempt: UsageReading) {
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
  // A unique mirror can identify the primary before a different linked response displaces it.
  if (primary && attempts.length) {
    const copies = attempts.filter((attempt) => mirror(primary, attempt))
    const copy = copies.length === 1 ? copies[0] : undefined
    if (copy && primary.responseId !== copy.responseId) {
      bind(primary, copy)
      bind(copy, primary)
    }
  }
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
