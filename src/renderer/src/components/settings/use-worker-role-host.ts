import { useEffect, useState } from 'react'
import { useAppStoreFields, useAppStoreKey } from '@/store/use-app-store-keys'
import { useDetectedAgents } from '@/lib/agent-session/launch/inventory/useDetectedAgents'
import { readHostAgentLaunchSettings } from '@/runtime/agent-launch-settings/agent-launch-settings-transport'
import type { AgentLaunchSettings } from '../../../../shared/agent-launch/choices/agent-launch-settings'
import type { SettingsHostScope } from '@/runtime/hosts/selection/settings-host-scope'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import {
  readChatProgram,
  resolveChatProgramContext
} from '@/lib/agent-session/launch/inventory/host-chat-program'
import { AGENT_LAUNCH_ROUTE_STATE_KEYS } from '@/lib/agent-session/launch/routing/agent-launch-route-input'
import { chatProviderAgents } from '@/runtime/native-chat/agent-catalogs/chat-provider-agents'
import { useChatProgramFacts } from '@/lib/agent-session/launch/inventory/host-chat-program-acquisition'
import { chatProgramInstalled } from '../../../../shared/agent-launch/picker/agent-launch-picker-rows'

export function useWorkerRoleHost({ target, available }: SettingsHostScope) {
  const environmentId = target.kind === 'environment' ? target.environmentId : null
  const revision = useAppStoreKey('runtimeEnvironments', (environments) => {
    const entry = environments.find((item) => item.id === environmentId)
    return entry?.pairingRevision ?? entry?.createdAt
  })
  const [launch, setLaunch] = useState<{ revision: number; settings: AgentLaunchSettings | null }>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!environmentId || revision === undefined || !available) {
      return
    }
    const controller = new AbortController()
    void readHostAgentLaunchSettings(
      { environmentId, pairingRevision: revision },
      controller.signal
    )
      .catch(() => null)
      .then((settings) => {
        if (!controller.signal.aborted) {
          setLaunch({ revision, settings })
        }
      })
    return () => controller.abort()
  }, [environmentId, revision, available, retry])
  const detectionTarget = environmentId
    ? { kind: 'runtime' as const, environmentId }
    : { kind: 'local' as const }
  const probe = useDetectedAgents(available ? detectionTarget : undefined, 'all')
  const workspace = environmentId
    ? { kind: 'git-worktree' as const, runtimeEnvironmentId: environmentId }
    : { kind: 'floating' as const }
  useChatProgramFacts(workspace, available)
  const statuses = useRuntimeStatusByEnvironmentId()
  const extra = useAppStoreFields(AGENT_LAUNCH_ROUTE_STATE_KEYS, (appState) => {
    const context = resolveChatProgramContext({ ...appState, hostStatuses: statuses }, workspace)
    return chatProviderAgents(context.executionHostId, statuses)
      .filter((agent) =>
        chatProgramInstalled(readChatProgram(statuses, agent, context, probe.detectedIds))
      )
      .join(' ')
  })
  const remote = launch?.revision === revision ? launch?.settings : undefined
  return {
    probe,
    extra,
    remote,
    refresh: () => {
      setRetry((v) => v + 1)
      void probe.refresh().catch(() => {})
    }
  }
}
