import { ANTIGRAVITY_ANALYTICS_RUNTIME_CAPABILITY } from '../../../../shared/remote-runtime/protocol/host-runtime-capabilities'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { UsageHistoryProvider } from '../../../../shared/usage-history-types'
import {
  USAGE_HISTORY_RUNTIME_CAPABILITY,
  type UsageHistorySnapshot,
  type UsageSnapshotQuery
} from '../../../../shared/usage-history-rpc'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { runtimeEnvironmentSupportsCapability } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import {
  fetchProviderAccountsSnapshot,
  type ProviderAccountsSnapshot
} from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import type { ManagedDataAccountsState } from '../../../../shared/agent-accounts/managed-account-types'
import type { BackendConnectionPurpose } from '../../../../shared/backend/backend-service-contract'
import { usageApiForHost } from '../../store/slices/usage/usage-host'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'

const HISTORY_REFRESH_TIMEOUT_MS = 15 * 60_000

export async function usageHistoryAccounts(
  target: RuntimeClientTarget
): Promise<ProviderAccountsSnapshot> {
  const accounts = await fetchProviderAccountsSnapshot(target)
  if (accounts.opencode) {
    return accounts
  }
  try {
    const data = await callRuntimeRpc<{ opencode?: ManagedDataAccountsState }>(
      target,
      'accounts.listData'
    )
    return { ...accounts, opencode: data.opencode }
  } catch {
    return accounts
  }
}

export async function resolveUsageHistoryTarget(
  target: RuntimeClientTarget
): Promise<RuntimeClientTarget> {
  if (target.kind === 'local' && isWebClientLocation()) {
    const environments = await window.api.runtimeEnvironments.list()
    const paired = environments?.length === 1 ? environments[0] : null
    if (!paired) {
      throw new Error('The paired historical usage host is unavailable')
    }
    return { kind: 'environment', environmentId: paired.id }
  }
  return target
}

export async function supportsUsageHistory(target: RuntimeClientTarget): Promise<boolean> {
  if (target.kind === 'environment') {
    return runtimeEnvironmentSupportsCapability(
      target.environmentId,
      USAGE_HISTORY_RUNTIME_CAPABILITY
    )
  }
  if (isWebClientLocation()) {
    const status = await window.api.runtime.getStatus()
    return status.capabilities?.includes(USAGE_HISTORY_RUNTIME_CAPABILITY) === true
  }
  return true
}

export function usageHistoryApi(target: RuntimeClientTarget, provider: UsageHistoryProvider) {
  const providerKey = {
    claude: 'claudeUsage',
    codex: 'codexUsage',
    opencode: 'openCodeUsage',
    antigravity: 'antigravityUsage',
    muse: 'museUsage'
  } as const
  const api = usageApiForHost(target, providerKey[provider])
  if (target.kind === 'environment' || isWebClientLocation()) {
    const supported =
      target.kind !== 'environment' ||
      provider !== 'antigravity' ||
      runtimeEnvironmentSupportsCapability(
        target.environmentId,
        ANTIGRAVITY_ANALYTICS_RUNTIME_CAPABILITY
      )
    return {
      getScanState: async (_purpose?: BackendConnectionPurpose) => {
        try {
          return await api.getScanState('recovery')
        } catch (error) {
          if (!(error instanceof RuntimeRpcCallError) || error.code !== 'method_not_found') {
            throw error
          }
          // Older history hosts lack usage.call; a small existing snapshot still proves their state.
          const snapshot = await callRuntimeRpc<UsageHistorySnapshot>(target, 'usage.getSnapshot', {
            provider,
            scope: 'all',
            range: '7d',
            limit: 0
          })
          return snapshot.scanState
        }
      },
      onConnectionChanged: undefined,
      getSnapshot: async (query: UsageSnapshotQuery, _purpose?: BackendConnectionPurpose) =>
        (await supported)
          ? callRuntimeRpc<UsageHistorySnapshot>(target, 'usage.getSnapshot', {
              provider,
              ...query
            })
          : null,
      refresh: async ({ force }: { force?: boolean }) =>
        (await supported)
          ? callRuntimeRpc(
              target,
              'usage.refresh',
              { provider, force },
              {
                timeoutMs: HISTORY_REFRESH_TIMEOUT_MS
              }
            )
          : undefined,
      setEnabled: async ({ enabled }: { enabled: boolean }) =>
        (await supported)
          ? callRuntimeRpc(target, 'usage.setEnabled', { provider, enabled })
          : undefined
    }
  }
  return api
}
