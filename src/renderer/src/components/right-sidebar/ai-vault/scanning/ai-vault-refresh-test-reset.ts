import { resetAiVaultForcedRescanBudgetForTest } from './ai-vault-forced-rescan-budget'
import { resetAgentSessionIdsRefreshKeys } from './ai-vault-agent-session-refresh-key'
import { resetAiVaultSessionResultCacheForTest } from './ai-vault-session-result-cache'
export function resetAiVaultForcedRescanThrottleForTest(): void {
  resetAiVaultForcedRescanBudgetForTest()
  resetAgentSessionIdsRefreshKeys()
  resetAiVaultSessionResultCacheForTest()
}
