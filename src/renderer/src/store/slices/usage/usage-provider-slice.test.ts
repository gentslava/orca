import { expect, it, onTestFinished, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { AppState } from '../../types'
import { createAntigravityUsageSlice } from './usage-provider-slices'

it('recovers a failed refresh even when a selection reads the preview before completion', async () => {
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
        scanState = { ...scanState, isScanning: true, lastScanStartedAt: 3 }
      } else if (scanState.isScanning) {
        joined.resolve()
        await finish.promise
        scanState = { ...scanState, isScanning: false, lastScanCompletedAt: 4 }
      }
      return scanState
    }
  }
  vi.stubGlobal('window', { api: { antigravityUsage } })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const store = createStore<AppState>()(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only this host's usage slice is read.
    (...args) => createAntigravityUsageSlice(...args) as AppState
  )
  store.setState({
    statsHost: { kind: 'local' },
    statsHostEpoch: 1,
    antigravityUsageFailure: { read: true, refresh: true, setting: true, terminal: false }
  })
  const retry = store.getState().refreshAntigravityUsage()
  await joined.promise
  await store.getState().setAntigravityUsageRange('90d')
  expect(store.getState().antigravityUsageFailure).toMatchObject({ read: false, refresh: true })
  finish.resolve()
  await retry
  expect(store.getState().antigravityUsageFailure).toEqual({
    read: false,
    refresh: false,
    setting: true,
    terminal: false
  })
})
