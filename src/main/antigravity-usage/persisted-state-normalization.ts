import type { AntigravityUsagePersistedState, AntigravityUsageSession } from './types'

const SCHEMA_VERSION = 13

export function getDefaultAntigravityUsageState(): AntigravityUsagePersistedState {
  return {
    schemaVersion: SCHEMA_VERSION,
    worktreeFingerprint: null,
    processedFiles: [],
    sessions: [],
    dailyAggregates: [],
    scanState: {
      enabled: false,
      lastScanStartedAt: null,
      lastScanCompletedAt: null,
      lastScanError: null
    }
  }
}

function count(value: number) {
  return Number.isSafeInteger(value) && value >= 0
}

function nullableText(value: string | null) {
  return value === null || typeof value === 'string'
}

function validDay(value: string) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false
  }
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function validTotals(
  input: number,
  cached: number,
  output: number,
  reasoning: number,
  total: number
) {
  return (
    [input, cached, output, reasoning, total].every(count) &&
    cached <= input &&
    reasoning <= output &&
    input + output === total
  )
}

function validBreakdowns(session: AntigravityUsageSession) {
  const { locationBreakdown, locationModelBreakdown } = session
  if (!validDay(session.lastActiveDay) || !session.eventCount || !session.totalTokens) {
    return false
  }
  for (const entries of [locationBreakdown, locationModelBreakdown]) {
    if (!Array.isArray(entries)) {
      return false
    }
    let events = 0
    let tokens = 0
    let lastDay = ''
    for (const entry of entries) {
      if (
        typeof entry?.locationKey !== 'string' ||
        !nullableText(entry.worktreeId) ||
        !validDay(entry.lastActiveDay) ||
        !count(entry.eventCount) ||
        !entry.eventCount ||
        !count(entry.totalTokens) ||
        !entry.totalTokens
      ) {
        return false
      }
      events += entry.eventCount
      tokens += entry.totalTokens
      if (entry.lastActiveDay > lastDay) {
        lastDay = entry.lastActiveDay
      }
    }
    if (
      events !== session.eventCount ||
      tokens !== session.totalTokens ||
      lastDay !== session.lastActiveDay
    ) {
      return false
    }
  }
  return locationModelBreakdown.every((entry) => typeof entry.modelKey === 'string')
}

function validReport({
  scanState,
  worktreeFingerprint,
  sessions,
  dailyAggregates
}: AntigravityUsagePersistedState) {
  const coverage = scanState?.coverage
  return (
    typeof scanState?.enabled === 'boolean' &&
    [scanState.lastScanStartedAt, scanState.lastScanCompletedAt].every(
      (value) => value === null || (count(value) && Number.isFinite(new Date(value).getTime()))
    ) &&
    nullableText(scanState.lastScanError) &&
    nullableText(worktreeFingerprint) &&
    (coverage === undefined ||
      (coverage && [coverage.logSessions, coverage.conflicts, coverage.undated].every(count))) &&
    Array.isArray(sessions) &&
    Array.isArray(dailyAggregates) &&
    (sessions.length === 0) === (dailyAggregates.length === 0) &&
    sessions.every(
      (row) =>
        typeof row?.sessionId === 'string' &&
        typeof row.firstTimestamp === 'string' &&
        typeof row.lastTimestamp === 'string' &&
        Date.parse(row.firstTimestamp) <= Date.parse(row.lastTimestamp) &&
        typeof row.primaryProjectLabel === 'string' &&
        nullableText(row.primaryModel) &&
        count(row.eventCount) &&
        validTotals(
          row.totalInputTokens,
          row.totalCachedInputTokens,
          row.totalOutputTokens,
          row.totalReasoningOutputTokens,
          row.totalTokens
        ) &&
        validBreakdowns(row)
    ) &&
    dailyAggregates.every(
      (row) =>
        validDay(row?.day) &&
        row.lastActiveDay === row.day &&
        typeof row.projectLabel === 'string' &&
        typeof row.projectKey === 'string' &&
        nullableText(row.model) &&
        nullableText(row.worktreeId) &&
        (row.reasoningIncomplete === undefined || typeof row.reasoningIncomplete === 'boolean') &&
        count(row.eventCount) &&
        row.eventCount > 0 &&
        row.totalTokens > 0 &&
        validTotals(
          row.inputTokens,
          row.cachedInputTokens,
          row.outputTokens,
          row.reasoningOutputTokens,
          row.totalTokens
        )
    )
  )
}

export function normalizeAntigravityUsageState(
  state: AntigravityUsagePersistedState
): AntigravityUsagePersistedState {
  // Rescan incompatible caches while preserving the user's opt-in.
  if (state.schemaVersion !== SCHEMA_VERSION || !validReport(state)) {
    const defaults = getDefaultAntigravityUsageState()
    return {
      ...defaults,
      scanState: { ...defaults.scanState, enabled: state.scanState?.enabled === true }
    }
  }
  return { ...state, processedFiles: [] }
}
