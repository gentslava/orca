export type UsageProviderId = 'claude' | 'codex' | 'opencode' | 'muse' | 'antigravity'

export type UsageProviderOverview = {
  id: UsageProviderId
  label: string
  enabled: boolean
  isScanning: boolean
  hasData: boolean
  lastScanCompletedAt: number | null
  lastScanError: string | null
  sessions: number
  activityLabel: 'turns' | 'events'
  activityCount: number
  totalTokens: number
  newInputTokens: number
  outputTokens: number
  cacheTokens: number
  reasoningTokens: number
  reasoningIncomplete?: boolean
  estimatedCostUsd: number | null
  /** The provider priced some of its tokens but not all, so `estimatedCostUsd` understates the bill. */
  hasPartialCost: boolean
  topModel: string | null
  topProject: string | null
  activeDays: number
}
