import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { formatLocalDay } from '../usage/reporting/range-query/usage-calendar-range'
import { createTestUsageStoreHost } from '../usage/usage-store-host-test-fixture'
import { aggregation } from './aggregation'
import {
  getDefaultAntigravityUsageState,
  normalizeAntigravityUsageState
} from './persisted-state-normalization'
import { AntigravityUsageStore } from './store'

it('restores dated model membership and rejects a report missing its session breakdown', async () => {
  const userDataPath = mkdtempSync(join(tmpdir(), 'orca-usage-'))
  onTestFinished(() => rmSync(userDataPath, { recursive: true, force: true }))
  const today = new Date('2026-04-25T12:00:00')
  vi.useFakeTimers({ toFake: ['Date'], now: today })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const event = (sessionId: string, model: string, daysAgo: number) => {
    const date = new Date(today)
    date.setDate(date.getDate() - daysAgo)
    return {
      sessionId,
      model,
      day: formatLocalDay(date),
      timestamp: date.toISOString(),
      projectKey: 'p',
      projectLabel: 'project',
      repoId: null,
      worktreeId: null,
      inputTokens: 10,
      cachedInputTokens: 0,
      outputTokens: 0,
      reasoningOutputTokens: 0,
      totalTokens: 10
    }
  }
  const state = {
    ...getDefaultAntigravityUsageState(),
    ...aggregation.aggregate([event('a', 'Y', 0), event('a', 'X', 20), event('b', 'X', 0)])
  }
  state.scanState.enabled = true
  state.scanState.lastScanCompletedAt = today.getTime()
  writeFileSync(join(userDataPath, 'orca-antigravity-usage.json'), JSON.stringify(state))
  const store = new AntigravityUsageStore(createTestUsageStoreHost({ userDataPath }))
  await store.whenLoaded()
  const model = (range: '7d' | '30d') =>
    store.getSnapshot('all', range).modelBreakdown.find((row) => row.key === 'X')
  expect(model('7d')).toMatchObject({ sessions: 1, events: 1, totalTokens: 10 })
  expect(model('30d')).toMatchObject({ sessions: 2, events: 2, totalTokens: 20 })

  state.sessions[0]!.locationModelBreakdown = []
  expect(normalizeAntigravityUsageState(state)).toMatchObject({
    sessions: [],
    dailyAggregates: [],
    scanState: { enabled: true, lastScanCompletedAt: null }
  })
})
