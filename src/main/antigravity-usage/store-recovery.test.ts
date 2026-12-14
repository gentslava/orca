import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import * as worker from '../usage/scan-worker/usage-scan-worker-spawn'
import { createTestUsageStoreHost } from '../usage/usage-store-host-test-fixture'
import { scanAntigravityUsage } from './scanner'
import { AntigravityUsageStore } from './store'

it('keeps a complete report through failed refreshes and retries after restart', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: 1000 })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const root = mkdtempSync(join(tmpdir(), 'orca-agy-refresh-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  function write(id: string, tokens: number | null) {
    const logs = join(root, 'brain', id, '.system_generated', 'logs')
    mkdirSync(logs, { recursive: true })
    const row = {
      type: 'PLANNER_RESPONSE',
      source: 'MODEL',
      created_at: '2026-04-25T12:00:00Z',
      input_tokens: tokens
    }
    writeFileSync(join(logs, 'transcript.jsonl'), tokens === null ? '{' : JSON.stringify(row))
  }
  const scan = vi
    .spyOn(worker, 'scanAntigravityUsageViaWorker')
    .mockImplementation(async ({ signal }) => ({
      operation: 'scan',
      providerId: 'antigravity',
      ...(await scanAntigravityUsage(
        { roots: [root], listedSlotParents: new Set() },
        [],
        [],
        () => {},
        async () => {},
        false,
        signal
      ))
    }))
  onTestFinished(() => scan.mockRestore())
  const host = createTestUsageStoreHost({ userDataPath: root })
  let confirmed = true
  host.antigravityWslSources = async () => ({ confirmed, geminiHomes: [], readers: [] })
  let store = new AntigravityUsageStore(host)
  const total = () => store.getSnapshot('all', 'all').summary.totalTokens
  await store.setEnabled(true)
  write('a', 10)
  write('b', null)
  await store.refresh()
  expect(total()).toBe(10)
  write('b', 20)
  await store.refresh()
  expect(total()).toBe(30)

  vi.setSystemTime(2000)
  confirmed = false
  write('b', 30)
  await store.refresh(true)
  await store.settleScansForShutdown()
  expect(total()).toBe(30)
  expect(store.getScanState()).toMatchObject({
    lastScanCompletedAt: 1000,
    lastScanError: expect.any(String)
  })
  vi.setSystemTime(3000)
  confirmed = true
  await store.refresh()
  expect(total()).toBe(40)
  expect(store.getScanState()).toMatchObject({ lastScanCompletedAt: 3000, lastScanError: null })

  write('b', null)
  await store.refresh(true)
  expect(total()).toBe(40)
  await store.flush()
  store = new AntigravityUsageStore(host)
  await store.refresh()
  expect(total()).toBe(40)
  write('b', 40)
  await store.refresh()
  expect(total()).toBe(50)

  const catalog = vi.spyOn(host, 'readCatalog').mockRejectedValueOnce(new Error('offline'))
  await expect(store.refresh(true)).rejects.toThrow('offline')
  catalog.mockRestore()
  await store.flush()
  store = new AntigravityUsageStore(host)
  await store.whenLoaded()
  expect(total()).toBe(50)
  write('b', 50)
  await store.refresh()
  expect(total()).toBe(60)
})

async function createPreviewStore() {
  const root = mkdtempSync(join(tmpdir(), 'orca-agy-preview-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const host = createTestUsageStoreHost({ userDataPath: root })
  const store = new AntigravityUsageStore(host)
  const scan = vi.spyOn(worker, 'scanAntigravityUsageViaWorker')
  onTestFinished(() => scan.mockRestore())
  await store.setEnabled(true)
  return { host, store, scan }
}

function scanResult(failedWslDistros: string[] = []) {
  return {
    operation: 'scan' as const,
    providerId: 'antigravity' as const,
    sessions: [],
    dailyAggregates: [],
    coverage: { logSessions: 0, conflicts: 0, undated: 0 },
    reportTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    incomplete: failedWslDistros.length > 0,
    wslReadFailed: failedWslDistros.length > 0,
    failedWslDistros
  }
}

it('does not let a concurrent preview hide a catalog failure', async () => {
  const { host, store, scan } = await createPreviewStore()
  scan.mockResolvedValue(scanResult())
  host.antigravityWslSources = async ({ waitForReady }) => ({
    confirmed: waitForReady,
    geminiHomes: [],
    readers: []
  })
  const entered = Promise.withResolvers<void>()
  const catalog = Promise.withResolvers<never>()
  vi.spyOn(host, 'readCatalog').mockImplementationOnce(() => {
    entered.resolve()
    return catalog.promise
  })
  const delayed = store.refresh(true)
  await entered.promise
  await expect(store.refresh(true)).resolves.toMatchObject({ isScanning: true })
  await expect(store.refresh()).resolves.toMatchObject({ isScanning: false, lastScanError: null })
  catalog.reject(new Error('offline'))
  await expect(delayed).rejects.toThrow('offline')
})

it('requires a successful recheck of a failed WSL distro absent from the second pass', async () => {
  const { host, store, scan } = await createPreviewStore()
  let distros = ['Alpha', 'Beta']
  host.antigravityWslSources = async ({ waitForReady }) => {
    if (waitForReady) {
      distros = ['Beta']
    }
    return {
      confirmed: true,
      geminiHomes: distros.map((distro) => `//wsl.localhost/${distro}/home/me/.gemini`),
      readers: distros.map((distro) =>
        distro === 'Beta' && distros.includes('Alpha')
          ? { distro, pending: true, error: 'pending' }
          : { distro, executable: 'node', readerPath: '/reader' }
      )
    }
  }
  scan.mockResolvedValueOnce(scanResult(['alpha'])).mockResolvedValue(scanResult())
  await store.refresh()
  await store.settleScansForShutdown()
  const incomplete = { lastScanCompletedAt: null, lastScanError: expect.any(String) }
  expect(store.getScanState()).toMatchObject(incomplete)
  await store.flush()
  const restored = new AntigravityUsageStore(host)
  await expect(restored.refresh()).resolves.toMatchObject(incomplete)
  distros = ['ALPHA', 'Beta']
  await expect(restored.refresh()).resolves.toMatchObject({
    lastScanCompletedAt: expect.any(Number),
    lastScanError: null
  })
})
