import { formatLocalDay } from '../usage/reporting/range-query/usage-calendar-range'
import type {
  AntigravityUsagePersistedState,
  AntigravityUsageSession,
  AntigravityUsageDailyAggregate
} from './types'

const SCHEMA_VERSION = 16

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

function calendarForZone(
  timeZone: string,
  localTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
) {
  if (timeZone === localTimeZone) {
    return formatLocalDay
  }
  if (typeof timeZone !== 'string') {
    return null
  }
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      era: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    })
    return (date: Date) => {
      const parts = formatter.formatToParts(date)
      const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
      // Intl uses 1 BC for ISO year zero.
      const year = part('era') === 'BC' ? 1 - Number(part('year')) : part('year')
      return [String(year).padStart(4, '0'), part('month'), part('day')].join('-')
    }
  } catch {
    return null
  }
}

export function getAntigravityReportDay(now: Date, reportTimeZone?: string): string {
  const formatDay = reportTimeZone && calendarForZone(reportTimeZone)
  return formatDay ? formatDay(now) : formatLocalDay(now)
}

function timestampOnDay(value: string, day: string, formatDay: (date: Date) => string) {
  if (typeof value !== 'string' || value.length !== 24) {
    return false
  }
  const date = new Date(value)
  return date.toJSON() === value && formatDay(date) === day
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

const counters = [
  'eventCount',
  'inputTokens',
  'cachedInputTokens',
  'outputTokens',
  'reasoningOutputTokens',
  'totalTokens'
] as const

type Counts = Pick<
  AntigravityUsageDailyAggregate,
  (typeof counters)[number] | 'reasoningIncomplete'
>

function validCounts(row: Counts) {
  return (
    count(row.eventCount) &&
    row.eventCount > 0 &&
    row.eventCount <= row.totalTokens &&
    (row.reasoningIncomplete === undefined || typeof row.reasoningIncomplete === 'boolean') &&
    validTotals(
      row.inputTokens,
      row.cachedInputTokens,
      row.outputTokens,
      row.reasoningOutputTokens,
      row.totalTokens
    )
  )
}

function sameCounts(a: Counts, b: Counts) {
  return (
    counters.every((key) => a[key] === b[key]) &&
    !!a.reasoningIncomplete === !!b.reasoningIncomplete
  )
}

function dailyKey(day: string, location: string, model: string, sessionId: string) {
  return JSON.stringify([day, location, model, sessionId])
}

// Each cached session fragment belongs to exactly one day and project.
function validBreakdowns(
  session: AntigravityUsageSession,
  daily: Map<string, AntigravityUsageDailyAggregate & { hasMissing: boolean }>
) {
  const { locationBreakdown, locationModelBreakdown, modelBreakdown } = session
  if (
    !Array.isArray(locationBreakdown) ||
    locationBreakdown.length !== 1 ||
    !Array.isArray(locationModelBreakdown) ||
    !Array.isArray(modelBreakdown) ||
    modelBreakdown.length !== locationModelBreakdown.length
  ) {
    return false
  }
  const location = locationBreakdown[0]!
  if (
    typeof location?.locationKey !== 'string' ||
    !validCounts(location) ||
    location.worktreeId !== session.primaryWorktreeId ||
    location.repoId !== session.primaryRepoId ||
    location.projectLabel !== session.primaryProjectLabel ||
    !sameCounts(location, {
      eventCount: session.eventCount,
      inputTokens: session.totalInputTokens,
      cachedInputTokens: session.totalCachedInputTokens,
      outputTokens: session.totalOutputTokens,
      reasoningOutputTokens: session.totalReasoningOutputTokens,
      totalTokens: session.totalTokens,
      reasoningIncomplete: session.reasoningIncomplete
    })
  ) {
    return false
  }
  const models = new Map(modelBreakdown.map((entry) => [entry?.modelKey, entry]))
  const remaining = { ...location }
  let incomplete = false
  for (const entry of locationModelBreakdown) {
    const model = models.get(entry?.modelKey)
    if (
      !model ||
      typeof entry?.modelKey !== 'string' ||
      typeof entry.modelLabel !== 'string' ||
      entry.locationKey !== location.locationKey ||
      entry.worktreeId !== location.worktreeId ||
      entry.repoId !== location.repoId ||
      !validCounts(entry) ||
      entry.modelLabel !== model.modelLabel ||
      !sameCounts(entry, model)
    ) {
      return false
    }
    models.delete(entry.modelKey)
    const row = daily.get(
      dailyKey(session.day, entry.locationKey, entry.modelKey, session.sessionId)
    )
    if (!row || row.worktreeId !== entry.worktreeId || row.repoId !== entry.repoId) {
      return false
    }
    row.hasMissing ||= !!entry.reasoningIncomplete
    incomplete ||= !!entry.reasoningIncomplete
    for (const key of counters) {
      remaining[key] -= entry[key]
      row[key] -= entry[key]
    }
  }
  return (
    counters.every((key) => remaining[key] === 0) && incomplete === !!location.reasoningIncomplete
  )
}

function validRollups(
  { sessions, dailyAggregates, reportTimeZone, scanState }: AntigravityUsagePersistedState,
  localTimeZone: string
) {
  if (reportTimeZone === undefined) {
    return !sessions.length && !dailyAggregates.length && scanState.lastScanCompletedAt === null
  }
  const formatDay = calendarForZone(reportTimeZone, localTimeZone)
  if (!formatDay) {
    return false
  }
  const daily = new Map<string, AntigravityUsageDailyAggregate & { hasMissing: boolean }>()
  let totalTokens = 0
  for (const row of dailyAggregates) {
    if (
      !validDay(row?.day) ||
      typeof row.sessionId !== 'string' ||
      typeof row.projectLabel !== 'string' ||
      typeof row.projectKey !== 'string' ||
      !nullableText(row.model) ||
      !nullableText(row.repoId) ||
      !nullableText(row.worktreeId) ||
      !validCounts(row) ||
      row.totalTokens > Number.MAX_SAFE_INTEGER - totalTokens
    ) {
      return false
    }
    totalTokens += row.totalTokens
    const key = dailyKey(row.day, row.projectKey, row.model ?? 'unknown', row.sessionId)
    if (daily.has(key)) {
      return false
    }
    daily.set(key, { ...row, hasMissing: false })
  }
  for (const row of sessions) {
    if (
      typeof row?.sessionId !== 'string' ||
      !validDay(row.day) ||
      !timestampOnDay(row.firstTimestamp, row.day, formatDay) ||
      !timestampOnDay(row.lastTimestamp, row.day, formatDay) ||
      row.firstTimestamp > row.lastTimestamp ||
      typeof row.primaryProjectLabel !== 'string' ||
      !nullableText(row.primaryModel) ||
      !validBreakdowns(row, daily)
    ) {
      return false
    }
  }
  return [...daily.values()].every(
    (row) => row.hasMissing === !!row.reasoningIncomplete && counters.every((key) => row[key] === 0)
  )
}

function validDistro(name: string) {
  return (
    typeof name === 'string' &&
    name.trim().length > 0 &&
    !/[\\/]/.test(name) &&
    !name.includes('\0')
  )
}

function validReport(state: AntigravityUsagePersistedState, localTimeZone: string) {
  const { scanState, worktreeFingerprint, sessions, dailyAggregates, failedWslDistros } = state
  const coverage = scanState?.coverage
  return (
    typeof scanState?.enabled === 'boolean' &&
    [scanState.lastScanStartedAt, scanState.lastScanCompletedAt].every(
      (value) => value === null || (count(value) && Number.isFinite(new Date(value).getTime()))
    ) &&
    nullableText(scanState.lastScanError) &&
    nullableText(worktreeFingerprint) &&
    (failedWslDistros === undefined ||
      (Array.isArray(failedWslDistros) && failedWslDistros.every(validDistro))) &&
    (coverage === undefined ||
      (coverage && [coverage.logSessions, coverage.conflicts, coverage.undated].every(count))) &&
    Array.isArray(sessions) &&
    Array.isArray(dailyAggregates) &&
    validRollups(state, localTimeZone)
  )
}

export function normalizeAntigravityUsageState(
  state: AntigravityUsagePersistedState
): AntigravityUsagePersistedState {
  const localTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  // Rescan incompatible caches while preserving the user's opt-in.
  if (state.schemaVersion !== SCHEMA_VERSION || !validReport(state, localTimeZone)) {
    const defaults = getDefaultAntigravityUsageState()
    return {
      ...defaults,
      scanState: { ...defaults.scanState, enabled: state.scanState?.enabled === true }
    }
  }
  const failedWslDistros = state.failedWslDistros?.map((name) => name.toLowerCase())
  return {
    ...state,
    processedFiles: [],
    failedWslDistros,
    worktreeFingerprint:
      failedWslDistros?.length || state.reportTimeZone !== localTimeZone
        ? null
        : state.worktreeFingerprint
  }
}
