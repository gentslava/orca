import { defineMethod } from '../core'
import {
  requireStructuredSessionHost,
  structuredCallerFor
} from './structured-sessions/creation/structured-agent-session-gate'
import { BackgroundTaskParams } from '#shared/rpc-contract/structured-agent-session-background-params'

export const STRUCTURED_AGENT_SESSION_BACKGROUND_ACTION_METHOD = defineMethod({
  name: 'agentSession.backgroundTask',
  share: 'not-shared',
  permission: 'workspace',
  callers: {
    phone: 'execution-host',
    teammate: { class: 'scoped', hostWindow: 'none', member: false }
  },
  params: BackgroundTaskParams,
  handler: async (params, ctx) =>
    requireStructuredSessionHost(ctx, params.envelope.sessionId).mutations.backgroundTask(
      structuredCallerFor(ctx),
      params
    )
})
