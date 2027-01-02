import type { initializeNamedCodexLaunch } from '../acquisition/codex-structured-connection-opener'
import type { StructuredAgentSessionAcquireInput } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { AgentSessionAccountKind } from '#shared/agent-session/failures/agent-session-availability'
import type { CodexJournalTranslator } from '../journal/codex-structured-journal-contracts'
import type { CodexDispatchEchoes } from '../turns/codex-structured-dispatch-echo'
import type { CodexSubagentExecutions } from '../background-work/codex-subagent-executions'
import type { CodexAppServerConnection } from '../../app-server/codex-app-server-connection-types'
import type { CodexStructuredSessionTeardown } from './codex-structured-session-teardown'
import type {
  CodexStructuredSessionAdapterDeps,
  CodexStructuredLaunch,
  CodexSession,
  CodexAcquisitionRegistry,
  CodexAcquisitionAttempt
} from './codex-structured-session-state'

export type CodexOpenContext = {
  named?: Awaited<ReturnType<typeof initializeNamedCodexLaunch>>
  mcpApps: boolean
  input: StructuredAgentSessionAcquireInput
  deps: CodexStructuredSessionAdapterDeps
  launch: CodexStructuredLaunch
  account: AgentSessionAccountKind | undefined
  sessions: Map<string, CodexSession>
  acquisitions: CodexAcquisitionRegistry
  attempt: CodexAcquisitionAttempt
  connection: CodexAppServerConnection
  sharedServer: boolean
  translator: CodexJournalTranslator | null
  dispatchEchoes: CodexDispatchEchoes
  subagentExecutions: CodexSubagentExecutions
  setPrimaryThreadId: (threadId: string) => void
  forceCloseUnexpected: CodexStructuredSessionTeardown['forceCloseUnexpected']
  unbindReadingControl?: () => void
}
