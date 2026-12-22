import type { AgentSessionOptionResult } from '../../../../shared/agent-session/agent-session-wire'
import type { StructuredAgentSessionMutationContext } from '../operations/structured-agent-session-mutation-context'
import type {
  AgentSessionTurnContext,
  TurnOutcome
} from '../operations/structured-agent-session-turns'
import { recordStructuredAgentSessionOptionIntent } from './structured-agent-session-option-intent'
import { resetStructuredAgentSessionModel } from './structured-agent-session-model-default'
import { confirmIdleStructuredAgentSessionOption } from './structured-agent-session-idle-option'
import { applyStructuredAgentSessionPermissionPick } from './structured-agent-session-live-permission'
import { AGENT_CHAT_PERMISSION_MODE_OPTION_ID } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode-option-id'

export async function applyStructuredAgentSessionOption(
  context: StructuredAgentSessionMutationContext,
  ctx: AgentSessionTurnContext,
  input: { key: string; value: string | null },
  readsWithoutModel: boolean,
  callerKey: string
): Promise<TurnOutcome<AgentSessionOptionResult>> {
  const { key, value } = input
  if (value === null) {
    const hasChild = Boolean(context.sessions.get(ctx.sessionId)?.child)
    return resetStructuredAgentSessionModel(context.deps, ctx, hasChild)
  }
  const pick = { key, value }
  const picked = await recordStructuredAgentSessionOptionIntent(context.deps, ctx, pick, {
    readsWithoutModel
  })
  if (picked.ok && key === 'model' && value) {
    context.deps.adapter.noteModelPick?.({ sessionId: ctx.sessionId, fence: ctx.fence })
  }
  if (picked.ok && key === AGENT_CHAT_PERMISSION_MODE_OPTION_ID) {
    applyStructuredAgentSessionPermissionPick(context, ctx)
    context.deps.onPermissionPicked?.(ctx.sessionId, callerKey)
  } else if (picked.ok) {
    const confirming = confirmIdleStructuredAgentSessionOption(context, ctx, pick)
    context.trackProviderOperation?.(confirming)
    void confirming.catch((error) => {
      ctx.logger.warn('confirming idle session metadata failed', {
        scope: 'idle-option',
        sessionId: ctx.sessionId,
        error
      })
    })
  }
  return picked
}
