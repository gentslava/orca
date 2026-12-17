import type { QueuedMessageCard } from './structured-agent-session-queued-cards'
import * as failure from '../failures/agent-session-failure'
import { agentSessionFailureStatedByRow } from '../failures/agent-session-visible-failures'
import { agentSessionWriteNotDoneParts } from '../failures/agent-session-refusal-notice'
import type { AgentSessionWriteNoticePart } from '../failures/agent-session-write-notice-copy'
import { dispatchWasWithdrawn } from '../requests/structured-agent-session-dispatch-rejection'
import { structuredAgentSessionAttemptFailureParts } from '../failures/structured-agent-session-rejection-words'

/** A returned card's words: a Stop withdrawal is not a send failure; the card's own Send is the retry, so failure words leave sending again out. */
export function queuedMessageReturnedNotice(
  card: Pick<QueuedMessageCard, 'returnedReason' | 'returnedRejection'>,
  agentName: string | undefined,
  statedFailures: readonly failure.AgentSessionFailureFact[]
): 'withdrawn' | AgentSessionWriteNoticePart[] | null {
  // Read exactly as a rejected submission: the typed fact decides, the reason is the fallback.
  const reason = card.returnedReason ?? null
  const rejection = card.returnedRejection
  // Saved uncertainty keeps its card and actions without a delivery warning.
  if (rejection?.kind === 'unconfirmed') {
    return null
  }
  if (agentSessionFailureStatedByRow(rejection, statedFailures)) {
    return agentSessionWriteNotDoneParts('send')
  }
  if (dispatchWasWithdrawn({ dispatchState: 'rejected', reason, rejection })) {
    return 'withdrawn'
  }
  return structuredAgentSessionAttemptFailureParts(
    { kind: 'rejected', reason },
    { agentName, retryControl: true },
    failure.readWholeAgentSessionFailureFact(rejection)
  )
}
