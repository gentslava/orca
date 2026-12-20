import { createUsageEventAggregation } from '../usage/rollups/usage-event-aggregation'
import type {
  UsageAttributedEventFields,
  UsageSession
} from '../usage/rollups/usage-rollup-records'
import type {
  AntigravityUsageMetric,
  AntigravityUsageSession,
  AntigravityUsageDailyAggregate
} from './types'

type Event = UsageAttributedEventFields & AntigravityUsageMetric

const rollups = createUsageEventAggregation<Event, AntigravityUsageMetric>({
  metric: {
    empty: () => ({}),
    fromEvent: (event) => (event.reasoningIncomplete ? { reasoningIncomplete: true } : {}),
    fold: (target, source) => {
      if (source.reasoningIncomplete) {
        target.reasoningIncomplete = true
      }
    }
  },
  cloneSessionForMerge: (session) => structuredClone(session)
})

// Day and project are the two filters that can split a session.
function createAccumulator() {
  const groups = new Map<string, ReturnType<typeof rollups.createAccumulator>>()
  let totalTokens = 0
  function add(event: Event) {
    // Every counter is nonnegative and bounded by the total across all days and projects.
    const next = totalTokens + event.totalTokens
    if (
      !Number.isSafeInteger(event.totalTokens) ||
      event.totalTokens <= 0 ||
      !Number.isSafeInteger(next)
    ) {
      throw new RangeError('Antigravity token usage is outside the safe integer range.')
    }
    totalTokens = next
    const key = `${event.day}:${event.projectKey}`
    let group = groups.get(key)
    if (!group) {
      group = rollups.createAccumulator()
      groups.set(key, group)
    }
    group.add(event)
  }
  function finalize() {
    const sessions: AntigravityUsageSession[] = []
    const dailyAggregates: AntigravityUsageDailyAggregate[] = []
    for (const group of groups.values()) {
      const result = group.finalize()
      const day = result.dailyAggregates[0]!.day
      for (const session of result.sessions) {
        sessions.push({ ...session, day })
      }
      for (const row of result.dailyAggregates) {
        dailyAggregates.push(row)
      }
    }
    dailyAggregates.sort(
      (a, b) => a.day.localeCompare(b.day) || a.projectLabel.localeCompare(b.projectLabel)
    )
    return { sessions, dailyAggregates }
  }
  return { add, finalize }
}

export function combineSessions(parts: AntigravityUsageSession[]) {
  const bySession = new Map<string, UsageSession<AntigravityUsageMetric>>()
  rollups.mergeSessions(bySession, parts)
  return rollups.finalizeSessions(bySession)
}

export const aggregation = { createAccumulator }
