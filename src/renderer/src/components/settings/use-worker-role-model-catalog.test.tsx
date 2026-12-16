// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionModelCatalogResult } from '../../../../shared/agent-session/agent-session-wire'
import { useWorkerRoleModelCatalog } from './use-worker-role-model-catalog'
const fixture = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/runtime/native-chat/requests/structured-agent-session-call', () => ({
  callStructuredAgentSession: fixture.read
}))
vi.mock('@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability', () => ({
  structuredAgentSessionHostKey: (target: { environmentId: string }) => target.environmentId,
  useStructuredAgentSessionHostCapabilityState: () => 'supported'
}))
vi.mock('@/runtime/agent-launch-settings/agent-launch-settings-transport', () => ({
  subscribeHostAgentLaunchSettings: () => () => {}
}))
vi.mock('@/store', () => ({
  useAppStore: (select: (state: object) => unknown) => select({ settings: {} })
}))
const catalog: AgentSessionModelCatalogResult = {
  origin: 'probe',
  fetchedAt: 1,
  modelsDifferByWorkspace: true,
  models: [
    {
      id: 'new-host-model',
      label: 'New host model',
      isDefault: false,
      efforts: [
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' }
      ]
    }
  ]
}

afterEach(cleanup)
describe('worker role model catalogs', () => {
  it('waits through an incomplete listing and rejects a late answer from the previous host', async () => {
    const old = Promise.withResolvers<AgentSessionModelCatalogResult>()
    fixture.read
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce({ origin: 'unknown', listingInProgress: true })
      .mockResolvedValueOnce(catalog)
    const { result, rerender } = renderHook(
      (environmentId: string) =>
        useWorkerRoleModelCatalog('codex', true, { kind: 'environment', environmentId }),
      { initialProps: 'windows' }
    )
    rerender('mac')
    await waitFor(() => expect(result.current.catalog?.models[0]?.id).toBe('new-host-model'))
    await act(async () => old.resolve({ origin: 'unknown' }))
    expect(result.current.catalog?.models[0]?.id).toBe('new-host-model')
  })
})
