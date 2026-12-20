import type { AgentCliInstallationProblem } from '../../agent-launch/catalog/agent-cli-installation-problem'
import { tuiAgentDisplayName } from '../../agent-launch/catalog/tui-agent-display-names'
import type { AgentSessionFailureSay } from './agent-session-failure-copy'

/** `host` is the reader's name for the chat's host; the host itself can only say this computer. */
export function agentCliTooOldWords(
  { agent, installedVersion, minimumVersion }: AgentCliInstallationProblem,
  say: AgentSessionFailureSay,
  host = 'this computer'
): string {
  return say('cliTooOld', {
    agent: tuiAgentDisplayName(agent) ?? agent,
    host,
    installedVersion,
    minimumVersion
  })
}
