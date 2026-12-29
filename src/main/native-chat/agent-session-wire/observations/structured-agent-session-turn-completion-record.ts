import type { AgentSessionRecord } from '#shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionTurnCompletion } from '#shared/agent-session/view/agent-session-turn-completion-wire'
import type { StructuredAgentSessionLatestRequest } from '#shared/agent-session/requests/structured-agent-session-latest-request'
import type { AgentSessionJournal } from '../../agent-session-journal/store/journal-store'
import { onlyQuestions, type SessionPromptHolds } from './structured-agent-session-prompt-hold'
import type { HostUsageLimitCut } from '../recovery/structured-agent-session-usage-limit-chain'
import type { StructuredAgentSessionStatusState } from './structured-agent-session-status-journal-projection'

export type CompletionFeedCursor = { epoch: string; sequence: number }

export type CompletionFeedSession = {
  journal: Pick<AgentSessionJournal, 'cursor'>
  params: { location: AgentSessionRecord['location'] }
  child?: { phase: 'starting' | 'ready' } | null
}

export type RequestMark = Pick<StructuredAgentSessionLatestRequest, 'kind' | 'id'>

/** Missing baseline makes first observation silent; settled/prompts track already-accounted edges. */
export type SessionBaseline = CompletionFeedCursor & {
  settled: RequestMark | null
  // The end running workers hold, and the subscribers already told it.
  held: (RequestMark & { heard: Set<string> }) | null
  // Usage-limit cut held for an automatic switch; kept until the next turn starts so accepting the continuation does not expose the old failed turn.
  switchHeld?: (RequestMark & { cut: HostUsageLimitCut }) | null
  /** The reply last told to every subscriber; a different one is still news, even from an earlier turn. */
  announcedReplyId: string | null
  prompts: ReadonlySet<string>
  asksOnlyQuestions: boolean
  latestState: StructuredAgentSessionStatusState
  promptHolds: SessionPromptHolds
}

export function settledMark(
  request: StructuredAgentSessionLatestRequest | null
): RequestMark | null {
  return request && request.turnState !== 'running' ? { kind: request.kind, id: request.id } : null
}

/** Work found already done is never announced; a running turn's own reply still will be. */
export function baselineReplyId(state: StructuredAgentSessionStatusState): string | null {
  return state.latestRequest?.turnState === 'running' && !state.withoutAssistantMessage
    ? null
    : (state.lastAssistantItemId ?? null)
}

export function buildTurnCompletion(
  sessionId: string,
  session: CompletionFeedSession,
  state: StructuredAgentSessionStatusState,
  turnId: string,
  outcome: AgentSessionTurnCompletion['outcome'],
  completedAt: number,
  announcedReplyId: string | null
): AgentSessionTurnCompletion {
  const withoutAssistantMessage =
    state.quiet ||
    state.quietAnswer ||
    (state.withoutAssistantMessage &&
      (!state.lastAssistantItemId || state.lastAssistantItemId === announcedReplyId))
  const { lastAssistantMessage } = state.summary
  return {
    scope: session.params.location,
    sessionId,
    turnId,
    outcome,
    completedAt,
    ...(outcome === 'failure' && state.latestRequest?.settledAt !== undefined
      ? { requestSettledAt: state.latestRequest.settledAt }
      : {}),
    ...(state.summary.status === 'attention'
      ? {
          awaitingUser: true as const,
          ...onlyQuestions(state.summary.attentionAsksOnlyQuestions)
        }
      : {}),
    ...(state.turnFailure ? { failure: state.turnFailure } : {}),
    ...(withoutAssistantMessage ? { withoutAssistantMessage: true as const } : {}),
    ...(!withoutAssistantMessage && lastAssistantMessage ? { lastAssistantMessage } : {}),
    ...(state.quiet ? { quiet: true as const } : {})
  }
}
