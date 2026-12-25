import type { AgentJournalMessageItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type {
  AGENT_MESSAGE_SOURCE,
  USER_MESSAGE_SOURCE
} from '../../../../shared/agent-session/journal/agent-session-message-source'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import {
  agentSessionSendBodyFingerprint,
  type StructuredAgentSessionTargetSelection
} from '../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { JournalContinuationLaunch } from '../../agent-session-journal/journal-send-admission'
import type { StructuredAgentSessionCaller } from '../host/structured-agent-session-host-types'
import type { AgentSessionTurnContext } from '../operations/structured-agent-session-turns'

export type StructuredSendAdmissionParams = {
  envelope: { clientOperationId: string; expectedRuntimeFence?: number | null }
  body: AgentJournalMessageItem
  steerIntoTurnItemId?: string
  delivery?: 'queue-if-active'
  steer?: true
  queuedImageCards?: boolean
  options?: Readonly<Record<string, string>>
  selection?: Readonly<Record<string, string>>
  optionsAgent?: StructuredAgentId
  targetSelection?: StructuredAgentSessionTargetSelection
  userSend?: true
  personsMessage?: true
  continuation?: true
  usageLimitContinuationOfTurnItemId?: string
  failedTurnContinuationOfTurnItemId?: string
  usageLimitContinuation?: { turnItemId: string; resetsAt: number; resetFromSwitch: true }
  expectedContinuationLaunch?: JournalContinuationLaunch
  expectedEpoch?: string
  /** Asked inside the admission write, right before it commits; a throw refuses the send as itself. */
  admitting?: () => void
} & Pick<StructuredAgentSessionCaller, 'readsAgent'>

export type StructuredSendHostParams = Pick<
  StructuredSendAdmissionParams,
  | 'steerIntoTurnItemId'
  | 'expectedContinuationLaunch'
  | 'expectedEpoch'
  | 'admitting'
  | 'failedTurnContinuationOfTurnItemId'
>

export type SendAdmissionContext = Pick<
  AgentSessionTurnContext,
  | 'resolvedBy'
  | 'sessionId'
  | 'logger'
  | 'journal'
  | 'fence'
  | 'operationReceipt'
  | 'agents'
  | 'agent'
  | 'persistedOptions'
  | 'currentWork'
  | 'readWork'
>

export function buildSendAdmissionJournalCommand(args: {
  sessionId: string
  fence: number
  params: StructuredSendAdmissionParams
  source: typeof USER_MESSAGE_SOURCE | typeof AGENT_MESSAGE_SOURCE | undefined
  roomOpener: boolean
  options: Record<string, string> | undefined
  targetSelection: StructuredAgentSessionTargetSelection | undefined
  fromPerson: boolean
  fromAgent: boolean
  deliveryMode: 'queue' | 'steer'
  switchOwesWork: boolean
  queueOnly: boolean
}) {
  const { params, source, roomOpener, targetSelection, switchOwesWork, queueOnly } = args
  return {
    kind: 'send-admission' as const,
    input: {
      clientMessageId: params.envelope.clientOperationId,
      body: params.body,
      payloadFingerprint: agentSessionSendBodyFingerprint(args.sessionId, params.body),
      fence: args.fence,
      handoverRecorded: true as const,
      origin: params.userSend ? ('client' as const) : roomOpener ? undefined : ('host' as const),
      ...(params.usageLimitContinuation
        ? { usageLimitContinuation: params.usageLimitContinuation }
        : {}),
      ...(source ? { source } : {}),
      options: args.options,
      ...(targetSelection ? { targetSelection } : {})
    },
    fromPerson: args.fromPerson,
    fromAgent: args.fromAgent,
    deliveryMode: args.deliveryMode,
    ...(params.steerIntoTurnItemId ? { steerIntoTurnItemId: params.steerIntoTurnItemId } : {}),
    ...(switchOwesWork ? { owesWork: true as const } : {}),
    ...(queueOnly ? { queueOnly: true as const } : {}),
    ...(params.usageLimitContinuationOfTurnItemId !== undefined
      ? { continuationOfTurnItemId: params.usageLimitContinuationOfTurnItemId }
      : params.failedTurnContinuationOfTurnItemId !== undefined
        ? {
            continuationOfTurnItemId: params.failedTurnContinuationOfTurnItemId,
            continuationMode: 'failed-turn' as const
          }
        : {}),
    ...(params.expectedContinuationLaunch
      ? { expectedContinuationLaunch: params.expectedContinuationLaunch }
      : {}),
    ...(params.expectedEpoch !== undefined ? { expectedEpoch: params.expectedEpoch } : {})
  }
}
