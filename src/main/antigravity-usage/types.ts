import type { AntigravityUsageCoverage } from '../../shared/agent-usage/analytics/antigravity-usage-types'
import type { UsageDailyAggregate, UsageSession } from '../usage/rollups/usage-rollup-records'
import type { UsageProviderStoreState } from '../usage/provider-lifecycle/usage-provider-store-contract'

export type AntigravityUsageMetric = {
  lastActiveDay: string
  reasoningIncomplete?: boolean
}
export type AntigravityUsageDailyAggregate = UsageDailyAggregate<AntigravityUsageMetric>
export type AntigravityUsageSession = UsageSession<AntigravityUsageMetric>
export type AntigravityUsagePersistedState = Omit<
  UsageProviderStoreState<'processedFiles'>,
  'sessions' | 'dailyAggregates'
> & {
  scanState: { coverage?: AntigravityUsageCoverage }
  sessions: AntigravityUsageSession[]
  dailyAggregates: AntigravityUsageDailyAggregate[]
}
