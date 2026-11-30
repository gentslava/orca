import { expect, it } from 'vitest'
import {
  createEmployeeEntryAdmission,
  type EmployeeEntryAdmissionDeps
} from './employee-entry-admission'
import { StructuredAgentSessionCreateRefusalError } from '../agent-session/launch/structured-agent-session-launch-errors'

const entry = {
  version: 1,
  status: 'ready',
  workspaceId: 'home::/srv/employee',
  agent: 'hermes'
} as const

function admission(storage = new Map<string, string>()) {
  const deps: EmployeeEntryAdmissionDeps = {
    read: async () => ({ kind: 'ready', entry }),
    prepare: async (environmentId) => ({
      environmentId,
      hostKeyFingerprint: 'host-key-a',
      installationId: 'installation-a',
      pairingRevision: 1,
      runtimeId: 'runtime-a',
      current: () => true
    }),
    inventory: async () => ({ authoritative: true, sessions: [] }),
    restore: async () => 'opened',
    launch: async () => ({ kind: 'structured', sessionId: 'chat-a' }),
    storage: () => ({
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        storage.set(key, value)
      },
      removeItem: (key) => {
        storage.delete(key)
      }
    }),
    delay: async () => {}
  }
  return { deps, storage }
}

it('shares an admission and restores its uncertain identity after renderer restart', async () => {
  const { deps, storage } = admission()
  const started = Promise.withResolvers<void>()
  const settled = Promise.withResolvers<Awaited<ReturnType<EmployeeEntryAdmissionDeps['launch']>>>()
  deps.launch = () => {
    started.resolve()
    return settled.promise
  }
  const open = createEmployeeEntryAdmission(deps)
  const first = open('environment-a')
  await started.promise
  expect(open('environment-a')).toBe(first)
  const boundary = [...storage.entries()].find(([key]) => key.includes(':receipt:'))?.[1]
  expect(JSON.parse(boundary ?? 'null')).toEqual({
    version: 1,
    environmentId: 'environment-a',
    hostKeyFingerprint: 'host-key-a',
    installationId: 'installation-a',
    workspaceId: 'home::/srv/employee',
    agent: 'hermes',
    pairingRevision: 1,
    runtimeId: 'runtime-a',
    state: 'attempting'
  })
  settled.resolve({ kind: 'visibility-unknown', sessionId: 'chat-a' })
  await expect(first).resolves.toMatchObject({ kind: 'pending', sessionId: 'chat-a' })
  deps.launch = async () => {
    throw new Error('An uncertain conversation must never be replaced')
  }
  deps.inventory = async () => {
    throw new Error('A known session restores directly')
  }
  const restarted = createEmployeeEntryAdmission(deps)
  await expect(restarted('environment-a')).resolves.toEqual({
    kind: 'opened',
    entry,
    workspaceId: 'home::/srv/employee',
    sessionId: 'chat-a',
    reused: true
  })
})

it('preserves the durable create boundary when the first reply has no identity', async () => {
  const { deps } = admission()
  deps.launch = async () => {
    throw new Error('Connection lost after create was sent')
  }
  await expect(createEmployeeEntryAdmission(deps)('environment-a')).resolves.toMatchObject({
    kind: 'failed'
  })
  const restarted = createEmployeeEntryAdmission(deps)
  await expect(restarted('environment-a')).resolves.toEqual({
    kind: 'pending',
    entry,
    reason: 'launch-outcome-unknown'
  })
  deps.inventory = async () => ({ authoritative: true, sessions: ['chat-recovered'] })
  await expect(restarted('environment-a')).resolves.toMatchObject({
    kind: 'opened',
    sessionId: 'chat-recovered',
    reused: true
  })
})

it('permits repair after proven pre-create refusal without clearing uncertain outcomes', async () => {
  const { deps, storage } = admission()
  deps.launch = async () => ({
    kind: 'failed',
    error: new StructuredAgentSessionCreateRefusalError('unsupported')
  })
  const open = createEmployeeEntryAdmission(deps)
  await expect(open('environment-a')).resolves.toMatchObject({
    kind: 'failed',
    reason: 'employee-chat-not-opened'
  })
  expect([...storage.keys()].filter((key) => key.includes(':receipt:'))).toEqual([])
  deps.launch = async () => ({ kind: 'structured', sessionId: 'chat-after-repair' })
  await expect(open('environment-a')).resolves.toMatchObject({
    kind: 'opened',
    sessionId: 'chat-after-repair',
    reused: false
  })
})

it('blocks create when durable storage fails and preserves a known gone conversation', async () => {
  const { deps } = admission()
  const createdSessions: string[] = []
  const store = deps.storage()
  deps.storage = () => ({
    ...store,
    setItem: () => {
      throw new Error('Storage unavailable')
    }
  })
  deps.launch = async () => {
    createdSessions.push('unexpected-chat')
    return { kind: 'structured', sessionId: 'unexpected-chat' }
  }
  await expect(createEmployeeEntryAdmission(deps)('environment-a')).resolves.toMatchObject({
    kind: 'failed'
  })
  expect(createdSessions).toEqual([])
  deps.storage = () => store
  deps.launch = async () => ({ kind: 'structured', sessionId: 'chat-original' })
  await expect(createEmployeeEntryAdmission(deps)('environment-a')).resolves.toMatchObject({
    kind: 'opened'
  })
  deps.restore = async () => 'gone'
  deps.launch = async () => {
    throw new Error('A missing saved chat must not create a replacement')
  }
  await expect(createEmployeeEntryAdmission(deps)('environment-a')).resolves.toEqual({
    kind: 'failed',
    entry,
    reason: 'employee-conversation-gone'
  })
})

it('restores after process restart but refuses a replaced installation and unknown inventory', async () => {
  const { deps } = admission()
  await expect(createEmployeeEntryAdmission(deps)('environment-a')).resolves.toMatchObject({
    kind: 'opened'
  })
  deps.prepare = async (environmentId) => ({
    environmentId,
    hostKeyFingerprint: 'host-key-a',
    installationId: 'installation-a',
    pairingRevision: 2,
    runtimeId: 'runtime-b',
    current: () => true
  })
  await expect(createEmployeeEntryAdmission(deps)('environment-a')).resolves.toMatchObject({
    kind: 'opened',
    sessionId: 'chat-a',
    reused: true
  })
  deps.prepare = async (environmentId) => ({
    environmentId,
    hostKeyFingerprint: 'host-key-a',
    installationId: 'installation-b',
    pairingRevision: 2,
    runtimeId: 'runtime-b',
    current: () => true
  })
  deps.restore = async () => {
    throw new Error('A replaced installation cannot activate the saved identity')
  }
  await expect(createEmployeeEntryAdmission(deps)('environment-a')).resolves.toEqual({
    kind: 'failed',
    entry,
    reason: 'employee-runtime-changed'
  })
  deps.inventory = async () => ({ authoritative: false, sessions: [] })
  deps.launch = async () => {
    throw new Error('Unknown inventory cannot prove a new chat is needed')
  }
  await expect(createEmployeeEntryAdmission(deps)('environment-b')).resolves.toEqual({
    kind: 'pending',
    entry,
    reason: 'conversation-pending'
  })
})
