import { createUsageEventAggregation } from '../usage/rollups/usage-event-aggregation'
import type { UsageAttributedEventFields } from '../usage/rollups/usage-rollup-records'
import type { AntigravityUsageMetric } from './types'

export const aggregation = createUsageEventAggregation<
  UsageAttributedEventFields & { reasoningIncomplete?: boolean },
  AntigravityUsageMetric
>({
  metric: {
    empty: () => ({ lastActiveDay: '' }),
    fromEvent: (event) => ({
      lastActiveDay: event.day,
      ...(event.reasoningIncomplete ? { reasoningIncomplete: true } : {})
    }),
    fold: (target, source) => {
      if (source.lastActiveDay > target.lastActiveDay) {
        target.lastActiveDay = source.lastActiveDay
      }
      if (source.reasoningIncomplete) {
        target.reasoningIncomplete = true
      }
    }
  },
  cloneSessionForMerge: (session) => structuredClone(session)
})
