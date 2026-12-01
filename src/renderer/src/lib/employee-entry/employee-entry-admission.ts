import {
  ReceiptSchema,
  receiptKey,
  receiptStorage,
  employeeEntryFailureReason,
  LAST_EMPLOYEE_ENVIRONMENT_KEY,
  type ReceiptStorage
} from './employee-entry-receipt'
import type { EmployeeEntry } from '../../../../shared/employee-entry/employee-entry'
import type { StructuredAgentLaunchSettlement } from '../agent-session/launch/continuation/structured-agent-launch-settlement'
import { StructuredAgentSessionCreateRefusalError } from '../agent-session/launch/structured-agent-session-launch-errors'
import { isDefinitiveAgentSessionCreateRefusal } from '../../../../shared/agent-session/failures/agent-session-definitive-refusal'

export type ReadyEmployeeEntry = Extract<EmployeeEntry, { status: 'ready' }>
export type EmployeeEntryReadResult =
  | { kind: 'none' }
  | { kind: 'pending'; entry: Extract<EmployeeEntry, { status: 'pending' }> }
  | { kind: 'ready'; entry: ReadyEmployeeEntry }
  | { kind: 'failed'; reason: string; entry?: NonNullable<EmployeeEntry> }

export type EmployeeEntryOpenResult =
  | { kind: 'none' }
  | { kind: 'pending'; entry: NonNullable<EmployeeEntry>; reason: string; sessionId?: string }
  | {
      kind: 'opened'
      entry: ReadyEmployeeEntry
      workspaceId: string
      sessionId: string
      reused: boolean
    }
  | { kind: 'failed'; reason: string; entry?: NonNullable<EmployeeEntry> }

export type EmployeeEntryIdentity = {
  environmentId: string
  hostKeyFingerprint: string
  installationId: string
  pairingRevision: number
  runtimeId: string
  current: () => boolean
}

export type EmployeeEntryAdmissionDeps = {
  read: (environmentId: string) => Promise<EmployeeEntryReadResult>
  prepare: (
    environmentId: string,
    entry: ReadyEmployeeEntry,
    create: boolean
  ) => Promise<EmployeeEntryIdentity>
  inventory: (
    entry: ReadyEmployeeEntry,
    identity: EmployeeEntryIdentity
  ) => Promise<{ authoritative: boolean; sessions: string[] }>
  restore: (
    entry: ReadyEmployeeEntry,
    identity: EmployeeEntryIdentity,
    sessionId: string
  ) => Promise<'opened' | 'gone' | 'unavailable'>
  launch: (
    entry: ReadyEmployeeEntry,
    identity: EmployeeEntryIdentity
  ) => Promise<StructuredAgentLaunchSettlement>
  storage: () => ReceiptStorage
  delay: (milliseconds: number) => Promise<void>
}

export function createEmployeeEntryAdmission(deps: EmployeeEntryAdmissionDeps) {
  const inFlight = new Map<string, Promise<EmployeeEntryOpenResult>>()
  const open = async (environmentId: string, create: boolean): Promise<EmployeeEntryOpenResult> => {
    let entry: NonNullable<EmployeeEntry> | undefined
    try {
      let read = await deps.read(environmentId)
      for (const delay of [250, 500]) {
        if (read.kind !== 'pending') {
          break
        }
        await deps.delay(delay)
        read = await deps.read(environmentId)
      }
      if (read.kind === 'none' || read.kind === 'failed') {
        return read
      }
      entry = read.entry
      const storage = receiptStorage(deps.storage)
      storage.setItem(LAST_EMPLOYEE_ENVIRONMENT_KEY, environmentId)
      if (read.kind === 'pending') {
        return { ...read, reason: 'assignment-pending' }
      }
      const ready = read.entry
      const identity = await deps.prepare(environmentId, ready, create)
      const current = () => {
        if (!identity.current()) {
          throw new Error('employee-host-changed')
        }
      }
      current()
      const key = receiptKey(identity, ready)
      const saved = storage.getItem(key)
      const receipt =
        saved === null
          ? null
          : (() => {
              try {
                return ReceiptSchema.parse(JSON.parse(saved))
              } catch {
                throw new Error('employee-receipt-invalid')
              }
            })()
      if (
        receipt &&
        (receipt.environmentId !== environmentId ||
          receipt.hostKeyFingerprint !== identity.hostKeyFingerprint ||
          receipt.workspaceId !== ready.workspaceId ||
          receipt.agent !== ready.agent)
      ) {
        throw new Error('employee-receipt-owner-mismatch')
      }
      if (receipt && receipt.installationId !== identity.installationId) {
        return { kind: 'failed', entry: ready, reason: 'employee-runtime-changed' }
      }
      const save = (sessionId?: string) => {
        current()
        storage.setItem(
          key,
          JSON.stringify({
            version: 1,
            environmentId,
            hostKeyFingerprint: identity.hostKeyFingerprint,
            installationId: identity.installationId,
            workspaceId: ready.workspaceId,
            agent: ready.agent,
            pairingRevision: identity.pairingRevision,
            runtimeId: identity.runtimeId,
            state: sessionId ? 'known' : 'attempting',
            ...(sessionId ? { sessionId } : {})
          })
        )
      }
      const restore = async (sessionId: string): Promise<EmployeeEntryOpenResult> => {
        current()
        const restored = await deps.restore(ready, identity, sessionId)
        current()
        if (restored === 'opened') {
          save(sessionId)
          return {
            kind: 'opened',
            entry: ready,
            workspaceId: ready.workspaceId,
            sessionId,
            reused: true
          }
        }
        return restored === 'gone'
          ? { kind: 'failed', entry: ready, reason: 'employee-conversation-gone' }
          : { kind: 'pending', entry: ready, sessionId, reason: 'conversation-unavailable' }
      }
      if (receipt?.sessionId) {
        return await restore(receipt.sessionId)
      }
      const inventory = await deps.inventory(ready, identity)
      current()
      const sessionId = inventory.sessions[0]
      if (sessionId) {
        save(sessionId)
        return await restore(sessionId)
      }
      if (receipt || !inventory.authoritative || !create) {
        return {
          kind: 'pending',
          entry: ready,
          reason: receipt ? 'launch-outcome-unknown' : 'conversation-pending'
        }
      }
      // A durable boundary must precede the first effect that can create a conversation.
      save()
      const settled = await deps.launch(ready, identity)
      current()
      if (settled.kind === 'structured' || settled.kind === 'visibility-unknown') {
        save(settled.sessionId)
        return settled.kind === 'structured'
          ? {
              kind: 'opened',
              entry: ready,
              workspaceId: ready.workspaceId,
              sessionId: settled.sessionId,
              reused: false
            }
          : {
              kind: 'pending',
              entry: ready,
              sessionId: settled.sessionId,
              reason: 'launch-outcome-unknown'
            }
      }
      if (
        (settled.kind === 'cancelled' && settled.sessionId === null) ||
        (settled.kind === 'failed' &&
          settled.error instanceof StructuredAgentSessionCreateRefusalError &&
          isDefinitiveAgentSessionCreateRefusal(settled.error.code))
      ) {
        storage.removeItem(key)
      }
      return { kind: 'failed', entry: ready, reason: 'employee-chat-not-opened' }
    } catch (error) {
      return {
        kind: 'failed',
        reason: employeeEntryFailureReason(error),
        ...(entry ? { entry } : {})
      }
    }
  }
  return (
    environmentId: string,
    options: { create?: boolean } = {}
  ): Promise<EmployeeEntryOpenResult> => {
    const pending = inFlight.get(environmentId)
    if (pending) {
      return pending
    }
    const operation = open(environmentId, options.create !== false).finally(() => {
      if (inFlight.get(environmentId) === operation) {
        inFlight.delete(environmentId)
      }
    })
    inFlight.set(environmentId, operation)
    return operation
  }
}
