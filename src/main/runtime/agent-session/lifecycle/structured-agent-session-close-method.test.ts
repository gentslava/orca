// @orca-isolated-worker -- This suite owns a real journal worker bundle and profile slot.
import type { WorkerEntryLayout } from '../../../worker-threads/worker-thread-entry-path'
import {
  journalSqlReaderPath,
  journalSqlWorkerPath
} from '../../../native-chat/agent-session-journal/sql-writer/journal-sql-worker-bundle.test-fixture'
import '../../rpc/dispatch/testing/unused-default-rpc-methods.test-fixture'
import { expect, it, vi } from 'vitest'
import { createStructuredAgentSessionLogger } from '../../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import { openTestAgentSessionRecordStoreSlot } from '../records/agent-session-record-store-test-harness'
import { RpcDispatcher } from '../../rpc/dispatcher'
import { STRUCTURED_AGENT_SESSION_REVEAL_METHODS } from '../../rpc/methods/structured-sessions/conversation/structured-agent-session-reveal'
import { STRUCTURED_AGENT_SESSION_CLOSE_METHOD } from '../../rpc/methods/structured-sessions/conversation/structured-agent-session-close-method'
import { STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY } from '../../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { AGENT_LAUNCH_RUNTIME_CAPABILITY } from '../../../../shared/agent-launch/contracts/agent-launch-runtime-capability'
import {
  AGENT_SESSION_CLOSE_ONLY_CLIENT_CAPABILITY,
  AGENT_SESSION_RENAME_ONLY_CLIENT_CAPABILITY
} from '../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import {
  AuthorityRuntime,
  B,
  G,
  authorityProfile,
  openAuthorityRuntime,
  root
} from './structured-agent-session-tab-authority.test-support'

vi.mock(import('../../../worker-threads/worker-thread-entry-path'), async (importOriginal) => {
  const original = await importOriginal()
  return {
    ...original,
    resolveWorkerThreadEntryPath(layout: WorkerEntryLayout, entry: string) {
      if (entry === 'journal-sql-worker-entry.js') {
        return journalSqlWorkerPath()
      }
      if (entry === 'journal-sql-reader-entry.js') {
        return journalSqlReaderPath()
      }
      return original.resolveWorkerThreadEntryPath(layout, entry)
    }
  }
})

vi.mock('../../../claude/cli-capabilities/claude-cli-flag-prewarm', () => ({
  prewarmClaudeCliFlags: async () => undefined
}))

const PHONE = {
  pairedDeviceId: 'phone',
  clientKind: 'mobile' as const,
  clientCapabilities: [STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY]
}
// What the paired CLI sends: launch, rename and close, never structured.v1.
// The local socket declares no client kind; the runtime stamps it as the local CLI.
const LOCAL_CLI = {}
const PAIRED_CLI = {
  pairedDeviceId: 'laptop',
  clientKind: 'runtime' as const,
  clientCapabilities: [
    AGENT_LAUNCH_RUNTIME_CAPABILITY,
    AGENT_SESSION_RENAME_ONLY_CLIENT_CAPABILITY,
    AGENT_SESSION_CLOSE_ONLY_CLIENT_CAPABILITY
  ]
}

async function closeRig() {
  const rig = await openAuthorityRuntime(
    await authorityProfile([B], { records: [B], visible: [B] })
  )
  await rig.runtime.restoreStructuredAgentSessionTabs()
  const rpc = new RpcDispatcher({
    runtime: rig.runtime,
    methods: [STRUCTURED_AGENT_SESSION_CLOSE_METHOD, ...STRUCTURED_AGENT_SESSION_REVEAL_METHODS]
  })
  const call = (method: string, sessionId: string, ctx: typeof PHONE | typeof PAIRED_CLI) =>
    rpc.dispatch({ id: method, authToken: 'token', method, params: { sessionId } }, ctx)
  return call
}

it('reports found only when the session id names a chat on this host', async () => {
  const call = await closeRig()

  expect(await call('agentSession.close', G, PHONE)).toMatchObject({
    ok: true,
    result: { ok: true, found: false }
  })
  expect(await call('agentSession.close', B, PHONE)).toMatchObject({
    ok: true,
    result: { ok: true, found: true }
  })
})

it('lets the paired CLI close a chat and nothing else', async () => {
  const call = await closeRig()

  expect(await call('agentSession.reveal', B, PAIRED_CLI)).toMatchObject({
    ok: false,
    error: { message: expect.stringContaining('structured_agent_session_unsupported') }
  })
  expect(await call('agentSession.close', B, PAIRED_CLI)).toMatchObject({
    ok: true,
    result: { ok: true, found: true }
  })
})

// After a restart a saved chat can be at rest before any window or phone has built the host.
it.each([
  ['the local CLI', LOCAL_CLI],
  ['the paired CLI', PAIRED_CLI]
])('lets %s close a chat at rest before the host is built', async (_caller, cli) => {
  const { profile } = await authorityProfile([B], { records: [B], visible: [B] })
  await openTestAgentSessionRecordStoreSlot({
    stateDirectory: root,
    hostId: 'local',
    teammateHomeBots: () => [],
    legacySessionTabIds: [],
    logger: createStructuredAgentSessionLogger()
  })
  const rpc = new RpcDispatcher({
    runtime: new AuthorityRuntime(profile),
    methods: [STRUCTURED_AGENT_SESSION_CLOSE_METHOD]
  })
  const close = (ctx: Parameters<RpcDispatcher['dispatch']>[1]) =>
    rpc.dispatch(
      { id: 'close', authToken: 'token', method: 'agentSession.close', params: { sessionId: B } },
      ctx
    )

  expect(await close(PHONE)).toMatchObject({
    ok: false,
    error: { message: expect.stringContaining('structured_agent_session_unsupported') }
  })
  expect(await close(cli)).toMatchObject({ ok: true, result: { ok: true, found: true } })
})
