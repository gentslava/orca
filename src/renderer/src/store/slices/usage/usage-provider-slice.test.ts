import { expect, it, onTestFinished, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { AppState } from '../../types'
import { createAntigravityUsageSlice } from './usage-provider-slices'

function usageStore(antigravityUsage: object) {
  vi.stubGlobal('window', { api: { antigravityUsage } })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const store = createStore<AppState>()(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only this host's usage slice is read.
    (...args) => createAntigravityUsageSlice(...args) as AppState
  )
  store.setState({ statsHost: { kind: 'local' }, statsHostEpoch: 1 })
  return store
}

it('uses the returned tracking state when another client re-enables usage during a disable', async () => {
  const scanState = {
    enabled: true,
    isScanning: false,
    lastScanStartedAt: 1,
    lastScanCompletedAt: 2,
    lastScanError: null,
    hasAnyAntigravityData: true
  }
  const earlier = Promise.withResolvers<typeof scanState>()
  const store = usageStore({
    setEnabled: async ({ enabled }: { enabled: boolean }) =>
      enabled ? earlier.promise : scanState,
    getScanState: async () => scanState,
    getSnapshot: async () => ({ scanState, summary: { totalTokens: 42 } }),
    refresh: async () => scanState
  })
  const pending = store.getState().setAntigravityUsageEnabled(true)
  await store.getState().setAntigravityUsageEnabled(false)
  earlier.resolve({ ...scanState, enabled: false })
  await pending
  expect(store.getState().antigravityUsageScanState).toEqual(scanState)
  expect(store.getState().antigravityUsageSummary?.totalTokens).toBe(42)
})

it('recovers a failed refresh even when a selection reads the preview before completion', async () => {
  const started = Promise.withResolvers<void>()
  const publish = Promise.withResolvers<void>()
  const joined = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  let scanState = {
    enabled: true,
    isScanning: false,
    lastScanStartedAt: 1,
    lastScanCompletedAt: 2,
    lastScanError: null,
    hasAnyAntigravityData: true
  }
  const antigravityUsage = {
    getScanState: async () => scanState,
    getSnapshot: async ({ range }: { range: string }) => ({ scanState, summary: { range } }),
    refresh: async ({ force }: { force: boolean }) => {
      if (force) {
        started.resolve()
        await publish.promise
        scanState = { ...scanState, isScanning: true, lastScanStartedAt: 3 }
      } else if (scanState.isScanning) {
        joined.resolve()
        await finish.promise
        scanState = { ...scanState, isScanning: false, lastScanCompletedAt: 4 }
      }
      return scanState
    }
  }
  const store = usageStore(antigravityUsage)
  store.setState({
    antigravityUsageFailure: { read: true, refresh: true, setting: true, terminal: false }
  })
  const retry = store.getState().refreshAntigravityUsage()
  await started.promise
  await store.getState().setAntigravityUsageRange('7d')
  expect(store.getState().antigravityUsageSummary?.range).toBe('7d')
  expect(store.getState().antigravityUsageScanState?.isScanning).toBe(true)
  publish.resolve()
  await joined.promise
  await store.getState().setAntigravityUsageRange('90d')
  expect(store.getState().antigravityUsageSummary?.range).toBe('90d')
  expect(store.getState().antigravityUsageFailure).toMatchObject({ read: false, refresh: true })
  finish.resolve()
  await retry
  expect(store.getState().antigravityUsageSummary?.range).toBe('90d')
  expect(store.getState().antigravityUsageScanState?.isScanning).toBe(false)
  expect(store.getState().antigravityUsageFailure).toEqual({
    read: false,
    refresh: false,
    setting: true,
    terminal: false
  })
})
