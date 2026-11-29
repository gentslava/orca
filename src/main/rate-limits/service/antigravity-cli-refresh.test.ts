import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseRpcRequestParams } from '../../runtime/rpc/dispatch/dispatcher-request-parsing'
import { ANTIGRAVITY_CLI_QUOTA_METHODS } from '../../runtime/rpc/methods/accounts/antigravity-cli-quota'
import { RateLimitService } from './rate-limit-service'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'

const { readUsageLogin, fetchAntigravityRateLimits } = vi.hoisted(() => ({
  readUsageLogin: vi.fn<() => Promise<string | null>>(),
  fetchAntigravityRateLimits: vi.fn<() => Promise<ProviderRateLimits>>()
}))

vi.mock('../../antigravity/native-account-host', () => ({
  getAntigravityAccountService: async () => ({ readUsageLogin })
}))
vi.mock('../providers/antigravity/antigravity-usage-fetcher', () => ({
  fetchAntigravityRateLimits
}))

const target = { runtime: 'host', wslDistro: null } as const
let service: RateLimitService

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-27T05:00:00Z'))
  readUsageLogin.mockReset().mockResolvedValue('first')
  fetchAntigravityRateLimits.mockReset().mockImplementation(async () => ({
    provider: 'antigravity',
    session: null,
    weekly: null,
    updatedAt: Date.now(),
    status: 'ok',
    error: null,
    buckets: [
      {
        name: 'Gemini Models · Five Hour Limit',
        usedPercent: 93,
        windowMinutes: 300,
        resetDescription: null,
        resetsAt: Date.now() + 60 * 60_000
      }
    ]
  }))
  service = new RateLimitService()
})

afterEach(() => {
  service.stop()
  vi.useRealTimers()
})

it('decodes a missing quota refresh target without discarding explicit WSL targets', () => {
  const method = ANTIGRAVITY_CLI_QUOTA_METHODS[1]
  const request = { id: 'quota', authToken: 'local', method: method.name }
  const meta = { runtimeId: 'local' }
  expect(parseRpcRequestParams(request, method, meta)).toEqual({ value: undefined })
  expect(
    parseRpcRequestParams(
      { ...request, params: { runtime: 'wsl', wslDistro: 'Ubuntu' } },
      method,
      meta
    )
  ).toEqual({ value: { runtime: 'wsl', wslDistro: 'Ubuntu' } })
  expect(
    parseRpcRequestParams({ ...request, params: { runtime: 'darwin' } }, method, meta).error
  ).toMatchObject({ ok: false, error: { code: 'invalid_argument' } })
})

it('starts fetching when enabled and refreshes a backgrounded profile after fifteen minutes', async () => {
  let enabled = false
  service.setAntigravityCliQuotaTarget(() => (enabled ? target : null))
  service.start({ fetchImmediately: false })
  await vi.advanceTimersByTimeAsync(15 * 60_000)
  expect(fetchAntigravityRateLimits).not.toHaveBeenCalled()

  enabled = true
  service.antigravityCliQuotaSettingChanged()
  await vi.advanceTimersByTimeAsync(0)
  expect((await service.getState()).antigravityCli?.session?.usedPercent).toBe(93)

  await vi.advanceTimersByTimeAsync(15 * 60_000)
  expect((await service.getState()).antigravityCli?.updatedAt).toBe(
    new Date('2026-11-27T05:30:00Z').getTime()
  )
})

it('rejects a reading if the CLI changes accounts midway', async () => {
  readUsageLogin.mockResolvedValueOnce('first').mockResolvedValueOnce('second')
  await expect(service.refreshAntigravityCliQuota(target)).rejects.toThrow(
    'The Antigravity account changed during refresh.'
  )
  expect((await service.getState()).antigravityCli).toMatchObject({
    status: 'error',
    session: null,
    weekly: null
  })
})

it('replaces a background eligibility failure with fresh quota after a manual refresh', async () => {
  let enabled = true
  const message = 'Antigravity is not available in your location.'
  fetchAntigravityRateLimits.mockResolvedValueOnce({
    provider: 'antigravity',
    session: null,
    weekly: null,
    updatedAt: Date.now(),
    status: 'unavailable',
    error: message
  })
  service.setAntigravityCliQuotaTarget(() => (enabled ? target : null))
  service.start({ fetchImmediately: false })
  await vi.advanceTimersByTimeAsync(0)

  expect((await service.getState()).antigravityCli).toMatchObject({
    provider: 'antigravity',
    status: 'error',
    error: message,
    session: null,
    weekly: null
  })

  await service.refreshAntigravityCliQuota()
  expect((await service.getState()).antigravityCli).toMatchObject({
    status: 'ok',
    error: null,
    session: { usedPercent: 93 }
  })

  enabled = false
  service.antigravityCliQuotaSettingChanged()
  expect((await service.getState()).antigravityCli).toBeNull()
})

it('hides receipts for another login or after the freshness window', async () => {
  await service.refreshAntigravityCliQuota(target)
  expect((await service.getState()).antigravityCli?.session?.usedPercent).toBe(93)
  readUsageLogin.mockResolvedValue('second')
  expect((await service.getState()).antigravityCli).toBeNull()
  readUsageLogin.mockResolvedValue('first')
  await vi.advanceTimersByTimeAsync(30 * 60_000)
  expect((await service.getState()).antigravityCli).toBeNull()
})

it('publishes expiry even when successive background refreshes fail', async () => {
  service.setAntigravityCliQuotaTarget(() => target)
  const snapshots: (number | undefined)[] = []
  let receivedFirst: () => void = () => {}
  let receivedExpiry: () => void = () => {}
  const first = new Promise<void>((resolve) => {
    receivedFirst = resolve
  })
  const expired = new Promise<void>((resolve) => {
    receivedExpiry = resolve
  })
  service.onStateChange((state) => {
    const percent = state.antigravityCli?.session?.usedPercent
    snapshots.push(percent)
    if (percent === 93) {
      receivedFirst()
    } else if (snapshots.includes(93)) {
      receivedExpiry()
    }
  })
  service.start({ fetchImmediately: false })
  await first
  fetchAntigravityRateLimits.mockRejectedValue(new Error('CLI unavailable'))

  await vi.advanceTimersByTimeAsync(15 * 60_000)
  expect((await service.getState()).antigravityCli?.session?.usedPercent).toBe(93)

  await vi.advanceTimersByTimeAsync(15 * 60_000)
  await expired
  expect(snapshots.at(-1)).toBeUndefined()
})
