import type { AcpStructuredSession } from '../session/acp-structured-session-contract'
import { acpSteerCommandText } from '../../../shared/agent-session/requests/acp-command-text'
import type { AgentJournalMessageItem } from '../../../shared/agent-session/journal/agent-session-journal-types'

export function acpSteerCommand(session: AcpStructuredSession, body: AgentJournalMessageItem) {
  const { options, connection } = session
  const text =
    options.hasSteerCommand && session.turns.running ? acpSteerCommandText(body) : undefined
  if (!text) {
    return undefined
  }
  return () => {
    if (!options.hasSteerCommand || !connection.sideCommand) {
      return undefined
    }
    const receipt = options.dialect.steerCommand?.receipt(text)
    options.steerReceipt = receipt
    const clear = () => {
      if (options.steerReceipt === receipt) {
        options.steerReceipt = undefined
      }
    }
    try {
      return connection.sideCommand(`/steer ${text}`, 30_000, clear).finally(clear)
    } catch (error) {
      clear()
      throw error
    }
  }
}
