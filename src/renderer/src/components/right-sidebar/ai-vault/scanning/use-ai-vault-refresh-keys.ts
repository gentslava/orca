import { useCallback, type RefObject } from 'react'
import type { ExecutionHostScope } from '../../../../../../shared/execution-host/execution-host'
import type { AiVaultSessionLimit } from '@/lib/agent-session/history/ai-vault-session-limit'
import { aiVaultSessionResultCacheKey } from '@/lib/agent-session/history/ai-vault-session-result-cache'
import { aiVaultLocalScanKey } from '../../../../../../shared/ai-vault/scanning/ai-vault-local-scan-key'
export function useAiVaultRefreshKeys({
  executionHostScopeRef,
  scopePathsRef,
  scopeOnlyRef,
  includeStructuredSessionsRef,
  sessionLimitRef
}: {
  executionHostScopeRef: RefObject<ExecutionHostScope>
  scopePathsRef: RefObject<readonly string[]>
  scopeOnlyRef: RefObject<boolean>
  includeStructuredSessionsRef: RefObject<boolean>
  sessionLimitRef: RefObject<AiVaultSessionLimit>
}) {
  const currentScanScopeKey = useCallback(
    () =>
      `${aiVaultSessionResultCacheKey(
        executionHostScopeRef.current,
        scopePathsRef.current,
        scopeOnlyRef.current,
        includeStructuredSessionsRef.current
      )}\n${sessionLimitRef.current}`,
    [
      executionHostScopeRef,
      scopePathsRef,
      scopeOnlyRef,
      includeStructuredSessionsRef,
      sessionLimitRef
    ]
  )
  const currentLocalScanKey = useCallback(
    () =>
      aiVaultLocalScanKey({
        scopePaths: scopePathsRef.current,
        scopeOnly: scopeOnlyRef.current,
        includeAntigravityIdeSessions: true,
        limit: sessionLimitRef.current === 'unlimited' ? undefined : sessionLimitRef.current,
        unlimited: sessionLimitRef.current === 'unlimited'
      }),
    [scopePathsRef, scopeOnlyRef, sessionLimitRef]
  )
  return { currentScanScopeKey, currentLocalScanKey }
}
