import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import type { StateCreator } from 'zustand'
import type { AppState } from '../../types'
import type { StatsSummary } from '../../../../../shared/diagnostics/process-stats-types'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  ANTIGRAVITY_ANALYTICS_RUNTIME_CAPABILITY,
  USAGE_ANALYTICS_RUNTIME_CAPABILITY
} from '../../../../../shared/remote-runtime/protocol/host-runtime-capabilities'
import { callRuntimeRpc } from '../../../runtime/rpc/calls/runtime-rpc-call'
import { runtimeEnvironmentSupportsCapabilities } from '../../../runtime/rpc/compatibility/runtime-capability-proof'
import { isWebClientLocation } from '../../../app-shell/platform/web-client-location'
import { usageHostKey } from '../usage/usage-host'
import { clearUsageProviderData } from '../usage/usage-provider-slices'

/** Whether the shown host computes usage: `unknown` when it could not be asked, so its reads report the failure. */
export type StatsHostUsageSupport = 'checking' | 'supported' | 'unsupported' | 'unknown'

type RefreshUsage = (supportsAntigravity: boolean, support: StatsHostUsageSupport) => void

export type StatsSlice = {
  statsSummary: StatsSummary | null
  /** The host Stats & Usage reads, picked with the Settings Host picker. */
  statsHost: RuntimeClientTarget
  /** Bumped on every new view (host switch, shown again, regained contact); work started under an older value stops and is dropped. */
  statsHostEpoch: number
  statsHostSupportsAntigravity: boolean
  statsHostUsageSupport: StatsHostUsageSupport
  setStatsHost: (host: RuntimeClientTarget) => void
  /** Manual refresh waits for the renewed view to identify its supported providers. */
  renewStatsHostView: (refreshUsage?: RefreshUsage) => void
  fetchStatsSummary: () => Promise<void>
}

const NO_ACTIVITY: StatsSummary = {
  totalAgentsSpawned: 0,
  totalPRsCreated: 0,
  totalAgentTimeMs: 0,
  firstEventAt: null
}

export const createStatsSlice: StateCreator<AppState, [], [], StatsSlice> = (set, get) => {
  const web = isWebClientLocation()
  const initialSupport = {
    statsHostUsageSupport: web ? 'checking' : 'supported',
    statsHostSupportsAntigravity: !web
  } as const
  // A contact notification can supersede the probe that a manual refresh started.
  let refreshAfterProbe: RefreshUsage | undefined
  const startView = (host: RuntimeClientTarget, patch: Partial<AppState>): void => {
    const epoch = get().statsHostEpoch + 1
    set({
      ...patch,
      statsHost: host,
      statsHostEpoch: epoch,
      // A browser can reconnect to an older runtime under the same pairing.
      ...(host.kind === 'local' || web
        ? initialSupport
        : get().statsHostUsageSupport === 'unknown'
          ? { statsHostUsageSupport: 'checking' }
          : {})
    })
    const finish = () => {
      const state = get()
      if (state.statsHostEpoch !== epoch) {
        return
      }
      const refresh = refreshAfterProbe
      refreshAfterProbe = undefined
      if (state.statsHostUsageSupport !== 'unsupported') {
        refresh?.(state.statsHostSupportsAntigravity, state.statsHostUsageSupport)
      }
    }
    if (host.kind === 'local') {
      finish()
      return
    }
    void runtimeEnvironmentSupportsCapabilities(
      host.environmentId,
      [USAGE_ANALYTICS_RUNTIME_CAPABILITY, ANTIGRAVITY_ANALYTICS_RUNTIME_CAPABILITY],
      undefined,
      [ANTIGRAVITY_ANALYTICS_RUNTIME_CAPABILITY]
    ).then(
      ([usage, antigravity]) => {
        if (get().statsHostEpoch === epoch) {
          set({
            statsHostUsageSupport: usage ? 'supported' : 'unsupported',
            statsHostSupportsAntigravity: antigravity === true
          })
          finish()
        }
      },
      () => {
        if (get().statsHostEpoch === epoch) {
          set({ statsHostUsageSupport: 'unknown' })
          finish()
        }
      }
    )
  }
  return {
    statsSummary: null,
    statsHost: { kind: 'local' },
    statsHostEpoch: 0,
    ...initialSupport,

    setStatsHost: (host) => {
      if (usageHostKey(get().statsHost) === usageHostKey(host)) {
        return
      }
      refreshAfterProbe = undefined
      startView(host, {
        statsSummary: null,
        statsHostUsageSupport: 'checking',
        statsHostSupportsAntigravity: false,
        ...clearUsageProviderData()
      })
    },

    renewStatsHostView: (refreshUsage) => {
      refreshAfterProbe = refreshUsage ?? refreshAfterProbe
      startView(get().statsHost, {})
    },

    fetchStatsSummary: async () => {
      const host = get().statsHost
      const epoch = get().statsHostEpoch
      try {
        const summary = await callRuntimeRpc<
          Extract<RpcResultByMethod['stats.summary'], StatsSummary>
        >(host, 'stats.summary')
        // An answer from an earlier view, even of the same host, is stale.
        if (get().statsHostEpoch === epoch) {
          // A host without a stats collector answers `{}`.
          set({ statsSummary: typeof summary?.totalAgentsSpawned === 'number' ? summary : null })
        }
      } catch (err) {
        if (get().statsHostEpoch === epoch) {
          console.error('Failed to fetch stats summary:', err)
          // The web client has always shown its unreachable server as having no activity.
          if (host.kind === 'local' && isWebClientLocation()) {
            set({ statsSummary: NO_ACTIVITY })
          }
        }
      }
    }
  }
}
