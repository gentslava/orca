import { readTestHostJournal } from '../../../agent-session-journal/chat-reads/journal-observation.test-support'
import { expect, vi } from 'vitest'
import { computeAgentSessionPayloadFingerprint } from '../../../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { readAgentJournalTurn } from '../../../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { activeStructuredAgentSessionTurnId } from '../../../../../shared/agent-session/view/structured-agent-session-live-turn'
import {
  claudeFrame as frame,
  type FakeConnection
} from '../../../../claude/structured/claude-structured-session-test-support'
import { invokeCanUseTool } from '../../../../claude/structured/permissions/claude-can-use-tool-test-support'
import {
  HOST_TEST_SESSION as SESSION,
  hostTestMessage,
  hostTestOperationId
} from './structured-agent-session-host-test-data.test-fixture'

import {
  fixture,
  CALLER,
  CAPABILITIES
} from './structured-agent-session-claude-stop-contract.test-fixture'
export function eventually<T>(assertion: () => T | Promise<T>): Promise<T> {
  return vi.waitFor(assertion, { timeout: 10_000 })
}

export function envelope(
  method: 'agentSession.send' | 'agentSession.cancel',
  fields: Record<string, unknown>,
  fence = fixture.store.getRecord(SESSION)!.lease.runtimeFence
) {
  return {
    sessionId: SESSION,
    clientOperationId: hostTestOperationId(),
    expectedRuntimeFence: fence,
    payloadFingerprint: computeAgentSessionPayloadFingerprint({
      method,
      sessionId: SESSION,
      fields
    })
  }
}

export async function send(text: string, fence?: number): Promise<string> {
  const body = hostTestMessage(text)
  const sent = await fixture.host.send(CALLER, {
    envelope: envelope('agentSession.send', { body }, fence),
    body
  })
  if (!sent.ok) {
    throw new Error('send refused')
  }
  return sent.value.clientMessageId
}

export async function dispatch(clientMessageId: string) {
  const submission = (await readTestHostJournal(fixture.host, SESSION)).submissions.findLast(
    (entry) =>
      entry.clientMessageId === clientMessageId || entry.queuedMessageId === clientMessageId
  )
  return { state: submission?.dispatchState, reason: submission?.reason }
}

export async function openTurn(
  connection: FakeConnection,
  text = 'Write a long reply.'
): Promise<string> {
  const clientMessageId = await send(text)
  await eventually(() =>
    expect(connection.sent.some((message) => JSON.stringify(message).includes(text))).toBe(true)
  )
  frame(connection, {
    type: 'system',
    subtype: 'init',
    uuid: `init-${text}`,
    model: 'claude-sonnet-5',
    capabilities: CAPABILITIES
  })
  const written = connection.sent.at(-1)!
  frame(connection, { ...written, uuid: written.uuid })
  frame(connection, {
    type: 'assistant',
    uuid: 'stopped-turn-leaf',
    parent_tool_use_id: null,
    message: { id: 'msg-1', role: 'assistant', content: [{ type: 'text', text: 'Working on' }] }
  })
  await eventually(async () => expect((await dispatch(clientMessageId)).state).toBe('accepted'))
  const turnId = activeStructuredAgentSessionTurnId(
    (await readTestHostJournal(fixture.host, SESSION)).items
  )
  expect(turnId).not.toBeNull()
  return turnId!
}

export function stop(turnId?: string) {
  const fields = turnId === undefined ? {} : { turnId }
  return fixture.host.cancel(CALLER, {
    envelope: envelope('agentSession.cancel', fields),
    ...fields
  })
}

export async function turnOutcome(): Promise<string | undefined> {
  await fixture.host.flushStreamedEvents(SESSION)
  const snapshot = await readTestHostJournal(fixture.host, SESSION)
  return readAgentJournalTurn(snapshot.items.findLast((item) => item.body.kind === 'turn')?.body)
    ?.outcome
}

export async function ask(
  connection: FakeConnection,
  toolName: string,
  input: Record<string, unknown>,
  signal?: AbortSignal
): Promise<{
  answered: ReturnType<typeof invokeCanUseTool>
  card: { itemId: string; expectedRevision: number }
}> {
  const answered = invokeCanUseTool(connection, toolName, 'permission-1', 'tool-1', {
    input,
    ...(signal ? { signal } : {})
  })
  const card = await eventually(async () => {
    await fixture.host.flushStreamedEvents(SESSION)
    const item = (await readTestHostJournal(fixture.host, SESSION)).items.find(
      (entry) => entry.body.kind === 'approval' || entry.body.kind === 'question'
    )
    expect(item).toBeDefined()
    return { itemId: item!.itemId, expectedRevision: item!.revision }
  })
  return { answered, card }
}
