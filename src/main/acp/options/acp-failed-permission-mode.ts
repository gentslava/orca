import type {
  AgentChatPermissionChoice,
  AgentChatPermissionMode
} from '../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { AgentSessionAcquisitionRefusal } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'

type FailedPermission = { mode: AgentChatPermissionMode; version: number; error: unknown }
export const failedModes = new WeakMap<object, FailedPermission>()
const isUnavailableAuto = (error: unknown): boolean =>
  error instanceof AgentSessionAcquisitionRefusal && error.reason === 'autoPermissionUnavailable'

export function unavailableAutoFailure(
  session: object,
  mode: AgentChatPermissionChoice,
  version: number
): boolean {
  const failed = failedModes.get(session)
  return failed?.mode === mode && failed.version === version && isUnavailableAuto(failed.error)
}

export function permissionFailureConverged(
  failed: FailedPermission,
  version: number,
  running: AgentChatPermissionChoice | null
): boolean {
  return failed.version !== version || (!isUnavailableAuto(failed.error) && running === failed.mode)
}
