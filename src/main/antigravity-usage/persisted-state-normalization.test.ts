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

const today = new Date('2026-04-25T12:00:00')
const localTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone

function event(sessionId: string, model: string, daysAgo: number, inputTokens = 10) {
  const date = new Date(today)
  date.setDate(date.getDate() - daysAgo)
  return {
    sessionId,
    model,
    day: formatLocalDay(date),
    timestamp: date.toISOString(),
    projectKey: 'worktree:w',
    projectLabel: 'project',
    repoId: null,
    worktreeId: 'w',
    inputTokens,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningOutputTokens: 0,
    totalTokens: inputTokens
  }
}

it('bounds the whole report across days before folding events or restoring a cache', () => {
  const accumulator = aggregation.createAccumulator()
  accumulator.add(event('a', 'X', 0, Number.MAX_SAFE_INTEGER))
  const excess = event('a', 'X', 1, 1)
  expect(() => accumulator.add(excess)).toThrow(RangeError)
  const state = {
    ...getDefaultAntigravityUsageState(),
    reportTimeZone: localTimeZone,
    ...accumulator.finalize()
  }
  expect(normalizeAntigravityUsageState(state).sessions[0]?.totalTokens).toBe(
    Number.MAX_SAFE_INTEGER
  )

  const other = aggregation.createAccumulator()
  other.add(excess)
  const additionalDay = other.finalize()
  state.sessions.push(...additionalDay.sessions)
  state.dailyAggregates.push(...additionalDay.dailyAggregates)
  expect(normalizeAntigravityUsageState(state)).toMatchObject({ sessions: [], dailyAggregates: [] })
})

it('keeps the last complete report on its original calendar until a scan in the new zone', () => {
  const accumulator = aggregation.createAccumulator()
  accumulator.add({
    ...event('a', 'X', 0),
    timestamp: '2026-04-25T02:00:00.000Z',
    day: '2026-04-25'
  })
  const report = {
    ...getDefaultAntigravityUsageState(),
    ...accumulator.finalize(),
    worktreeFingerprint: 'catalog',
    reportTimeZone: localTimeZone === 'UTC' ? 'Asia/Shanghai' : 'UTC'
  }
  report.scanState.lastScanCompletedAt = 1000
  const restored = normalizeAntigravityUsageState(report)
  expect(restored).toMatchObject({
    worktreeFingerprint: null,
    sessions: [{ day: '2026-04-25', totalTokens: 10 }],
    dailyAggregates: [{ day: '2026-04-25', totalTokens: 10 }],
    scanState: { lastScanCompletedAt: 1000 }
  })
  for (const reportTimeZone of ['America/Los_Angeles', 'unknown', undefined]) {
    expect(normalizeAntigravityUsageState({ ...report, reportTimeZone }).sessions).toEqual([])
  }
})

it('restores dated model membership and rejects a report missing its session breakdown', async () => {
  const userDataPath = mkdtempSync(join(tmpdir(), 'orca-usage-'))
  onTestFinished(() => rmSync(userDataPath, { recursive: true, force: true }))
  vi.useFakeTimers({ toFake: ['Date'], now: today })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const accumulator = aggregation.createAccumulator()
  for (const row of [
    event('a', 'Y', 0),
    event('a', 'X', 20),
    event('b', 'X', 0),
    event('b', 'X', -1),
    event('c', 'X', -1)
  ]) {
    accumulator.add(row)
  }
  const state = {
    ...getDefaultAntigravityUsageState(),
    reportTimeZone: localTimeZone,
    ...accumulator.finalize()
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

  expect(store.getSnapshot('orca', '7d')).toMatchObject({
    summary: { sessions: 2, events: 2, totalTokens: 20 },
    daily: [{ day: '2026-04-25', totalTokens: 20 }]
  })
  expect(
    store.getSnapshot('all', '7d').recentSessions.find((row) => row.sessionId === 'b')
  ).toMatchObject({ events: 1, totalTokens: 10 })
  expect(store.getSnapshot('all', 'all').summary.totalTokens).toBe(50)
  vi.setSystemTime(new Date('2026-04-26T12:00:00'))
  expect(model('7d')).toMatchObject({ sessions: 2, events: 3, totalTokens: 30 })

  const offset = structuredClone(state)
  const session = offset.sessions[0]!
  session.lastTimestamp = session.lastTimestamp.replace('Z', '+00:00')
  expect(normalizeAntigravityUsageState(offset).sessions).toEqual([])

  const forged = structuredClone(state)
  Object.assign(forged.dailyAggregates[0]!, { reasoningIncomplete: true, hasMissing: true })
  expect(normalizeAntigravityUsageState(forged).sessions).toEqual([])

  const inconsistent = structuredClone(state)
  inconsistent.sessions[0]!.locationModelBreakdown[0]!.worktreeId = null
  expect(normalizeAntigravityUsageState(inconsistent).sessions).toEqual([])
  state.sessions[0]!.locationModelBreakdown = []
  expect(normalizeAntigravityUsageState(state)).toMatchObject({
    sessions: [],
    dailyAggregates: [],
    scanState: { enabled: true, lastScanCompletedAt: null }
  })
})
