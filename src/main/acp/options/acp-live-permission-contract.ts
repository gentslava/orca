import type { AgentChatPermissionChoice } from '../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import {
  acpLaunchPermission,
  assertAutoPermissionOffered
} from '../launch/acp-launch-permission-modes'
import type { LivePermissionSession } from './acp-live-permission-mode'

export function sharedPermissionModesForPick(
  session: LivePermissionSession,
  mode: AgentChatPermissionChoice
) {
  const { spec } = session
  if (
    mode === 'own' ||
    !session.connection.shared ||
    !spec.permissionModeConfig?.fullAccessAtLaunch ||
    typeof spec.sharedServer !== 'object'
  ) {
    return undefined
  }
  const plain = new Set(spec.args({ fullAccess: false, pluginDirs: [] }))
  const grants = spec.args({ fullAccess: true, pluginDirs: [] }).filter((arg) => !plain.has(arg))
  const stripped = spec.sharedServer.stripArgs ?? []
  if (grants.length === 0 || !grants.every((arg) => stripped.includes(arg))) {
    return undefined
  }
  return acpLaunchPermission(spec, mode === 'full-access', mode).permissionModes
}

export function assertLiveAutoPermissionOffered(
  session: LivePermissionSession,
  mode: AgentChatPermissionChoice,
  value: string
): void {
  if (mode === 'auto' && session.spec.permissionModeConfig?.checkAutoOffered) {
    assertAutoPermissionOffered(
      session.options.configOptions,
      session.options.permissionConfigId(),
      value,
      session.spec.agent
    )
  }
}
