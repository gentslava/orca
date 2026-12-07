import { agentSessionFailureFact } from '../../../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../../../shared/agent-session/failures/agent-session-failure-words'
import { claudeRecord, claudeText } from './claude-structured-item-translation'

export function claudeResultPermissionFailure(message: Record<string, unknown>) {
  if (
    message.is_error !== true ||
    message.subtype !== 'success' ||
    message.terminal_reason !== 'completed' ||
    message.stop_reason !== 'end_turn' ||
    message.api_error_status != null ||
    !claudeText(message.result)?.trim() ||
    (Array.isArray(message.errors) && message.errors.length > 0) ||
    !Array.isArray(message.permission_denials) ||
    !message.permission_denials.some(
      (denial) => claudeRecord(denial)?.auto_mode_unchecked === 'no_verdict'
    )
  ) {
    return null
  }
  return agentSessionFailureWords(agentSessionFailureFact('permissionCheckUnavailable'), {
    agentName: 'Claude',
    surface: 'row'
  })
}
