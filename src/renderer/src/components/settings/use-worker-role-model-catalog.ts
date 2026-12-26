import { useAgentSettingsModelCatalog } from '../agent/launch-settings/use-agent-settings-model-catalog'
import type { SettingsHostScope } from '@/runtime/hosts/selection/settings-host-scope'
import { getAgentSessionOptionLaunchCatalog } from '../../../../shared/agent-session/options/agent-session-option-catalog'
import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import type { AgentSessionOptionCatalog } from '../../../../shared/agent-session/options/catalog-providers/agent-session-option-catalog-types'
import {
  applyStructuredAgentSessionModelCatalog,
  createStructuredAgentSessionOptionState
} from '../../../../shared/agent-session/options/structured-agent-session-options'
import { readAgentSessionUnavailable } from '../../../../shared/agent-session/failures/agent-session-availability'
import type { AgentSessionModelCatalogResult } from '../../../../shared/agent-session/agent-session-wire'
function roleCatalog(
  agent: string,
  saved: AgentSessionModelCatalogResult | undefined
): AgentSessionOptionCatalog | null {
  const seed = getAgentSessionOptionLaunchCatalog(agent)
  return seed && saved && saved.origin !== 'unknown' && saved.models.length > 0
    ? applyStructuredAgentSessionModelCatalog(
        createStructuredAgentSessionOptionState(agent, seed),
        seed,
        saved,
        { newLaunch: false, coherentCatalog: true }
      ).catalog
    : null
}

export function useWorkerRoleModelCatalog(
  agent: string | undefined,
  enabled: boolean,
  target: SettingsHostScope['target'],
  model?: string
) {
  const active = enabled && agent && isTuiAgent(agent) ? agent : null
  const { catalog, refresh, loading, usesSeedModels } = useAgentSettingsModelCatalog(
    active ?? 'codex',
    active ? target : null,
    model
  )
  const unavailable = readAgentSessionUnavailable(catalog?.unavailable)
  return {
    catalog: active ? roleCatalog(active, catalog) : null,
    refresh,
    isRefreshing: loading,
    error: active && !loading && usesSeedModels && !unavailable,
    unavailable
  }
}
