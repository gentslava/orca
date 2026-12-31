import type * as FsPromises from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { httpFetch, spawn, wslHome } = vi.hoisted(() => ({
  httpFetch: vi.fn(),
  spawn: vi.fn(),
  wslHome: '\\\\wsl.localhost\\Ubuntu\\home\\qa\\.codex'
}))
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof FsPromises>()
  return {
    ...fs,
    // The host's own Codex config must not route these reads.
    stat: (path: string) =>
      /^\/etc\/codex\/|[\\/]OpenAI[\\/]Codex[\\/]/.test(path)
        ? Promise.reject(Object.assign(new Error('missing'), { code: 'ENOENT' }))
        : fs.stat(path),
    access: (path: string) =>
      path === join(wslHome, 'auth.json') ? Promise.resolve() : fs.access(path),
    readFile: (path: string, encoding: BufferEncoding) =>
      path === join(wslHome, 'auth.json')
        ? Promise.resolve('{"tokens":{"access_token":"qa-token","account_id":"acct"}}')
        : fs.readFile(path, encoding)
  }
})
vi.mock('../../../network/http-client', () => ({ getMainHttpClient: () => ({ fetch: httpFetch }) }))
vi.mock('../../../worker-thread-child-process/worker-thread-child-process', () => ({
  spawnProcessOnWorkerThread: spawn
}))
vi.mock('../../../wsl/filesystem/wsl-unc-access-gate', () => ({
  blockedWslDistroForPath: async () => null
}))
vi.mock(import('../../../codex/history/index/codex-state-db-off-main'), async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    readCodexStateDbBackfillPendingStateOffMain: async (home: string) =>
      home === wslHome ? 'not-pending' : actual.readCodexStateDbBackfillPendingStateOffMain(home)
  }
})

import { setDefaultProxySessionResolver } from '../../../network/electron-default-proxy-session'
import { consumeCodexRateLimitResetCredit, fetchCodexRateLimits } from './codex-fetcher'
import {
  chatgptAuth,
  createCodexTestHomeTracker,
  createFakeAppServerChild
} from './codex-app-server-usage.test-fixture'

const { homeWithAuth, cleanup } = createCodexTestHomeTracker('codex-appserver-')
afterAll(cleanup)

const NOW_SECONDS = 1_800_000_000
const NOW_MS = NOW_SECONDS * 1000

afterEach(() => {
  setDefaultProxySessionResolver(null)
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW_MS)
  spawn.mockReset()
  httpFetch.mockReset()
})

describe('Codex reset credit redemption via app-server first', () => {
  it('rechecks consent after initialization without dispatching or falling back after refusal', async () => {
    const refusal = new Error('Automatic reset disabled during initialization')
    let allowed = true
    const requests: string[] = []
    spawn.mockImplementation(() =>
      createFakeAppServerChild((req, emitStdout) => {
        requests.push(req.method)
        if (req.method === 'initialize') {
          allowed = false
          emitStdout(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: {} }))
        }
      })
    )
    await expect(
      consumeCodexRateLimitResetCredit({
        codexHomePath: homeWithAuth(chatgptAuth(NOW_SECONDS + 3600)),
        idempotencyKey: 'revoked-reset',
        beforeDispatch: () => {
          if (!allowed) {
            throw refusal
          }
        }
      })
    ).rejects.toBe(refusal)
    expect(requests).not.toContain('account/rateLimitResetCredit/consume')
    expect(httpFetch).not.toHaveBeenCalled()
  })

  it.each(['reset', 'nothingToReset', 'noCredit', 'alreadyRedeemed'] as const)(
    'sends account/rateLimitResetCredit/consume via app-server first and maps %s',
    async (outcome) => {
      const seenParams: unknown[] = []
      spawn.mockImplementation(() =>
        createFakeAppServerChild((req, emitStdout) => {
          if (req.method === 'initialize') {
            emitStdout(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: {} }))
          } else if (req.method === 'account/rateLimitResetCredit/consume') {
            seenParams.push(req.params)
            emitStdout(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { outcome } }))
          }
        })
      )
      const home = homeWithAuth(chatgptAuth(NOW_SECONDS + 3600))
      const actual = await consumeCodexRateLimitResetCredit({
        codexHomePath: home,
        idempotencyKey: 'key-123'
      })
      expect(actual).toBe(outcome)
      expect(seenParams).toEqual([{ idempotencyKey: 'key-123' }])
      expect(httpFetch).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['-32601 Method not found', -32601, 'Method not found'],
    [
      '-32600 unknown variant (Codex serde refusal)',
      -32600,
      'Invalid request: unknown variant `account/rateLimitResetCredit/consume`, expected one of `account/read`'
    ]
  ])(
    'falls back to honest-client HTTP when an older Codex CLI returns %s',
    async (_, code, message) => {
      spawn.mockImplementation(() =>
        createFakeAppServerChild((req, emitStdout) => {
          if (req.method === 'initialize') {
            emitStdout(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: {} }))
          } else if (req.method === 'account/rateLimitResetCredit/consume') {
            emitStdout(
              JSON.stringify({
                jsonrpc: '2.0',
                id: req.id,
                error: { code, message }
              })
            )
          }
        })
      )
      httpFetch.mockResolvedValue(new Response(JSON.stringify({ code: 'reset' }), { status: 200 }))
      const home = homeWithAuth(chatgptAuth(NOW_SECONDS + 3600))
      const actual = await consumeCodexRateLimitResetCredit({
        codexHomePath: home,
        idempotencyKey: 'key-old-cli'
      })
      expect(actual).toBe('reset')
      expect(httpFetch).toHaveBeenCalledTimes(1)
      const headers = new Headers(httpFetch.mock.calls[0]?.[1]?.headers)
      expect(headers.get('user-agent')).toBe('Orca')
      expect(headers.get('originator')).toBe('orca')
    }
  )

  it('does not fall back to HTTP on -32603 runtime errors even if message mentions unknown method', async () => {
    spawn.mockImplementation(() =>
      createFakeAppServerChild((req, emitStdout) => {
        if (req.method === 'initialize') {
          emitStdout(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: {} }))
        } else if (req.method === 'account/rateLimitResetCredit/consume') {
          emitStdout(
            JSON.stringify({
              jsonrpc: '2.0',
              id: req.id,
              error: { code: -32603, message: 'internal failure: unknown method upstream' }
            })
          )
        }
      })
    )
    const home = homeWithAuth(chatgptAuth(NOW_SECONDS + 3600))
    await expect(
      consumeCodexRateLimitResetCredit({ codexHomePath: home, idempotencyKey: 'key-runtime-err' })
    ).rejects.toThrow('Codex reset failed: internal failure: unknown method upstream')
    expect(httpFetch).not.toHaveBeenCalled()
  })

  it('rejects without HTTP fallback and releases the home lock when app-server exits mid-request', async () => {
    let call = 0
    spawn.mockImplementation(() =>
      createFakeAppServerChild((req, emitStdout, emitClose) => {
        if (req.method === 'initialize') {
          emitStdout(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: {} }))
        } else if (req.method === 'account/rateLimitResetCredit/consume') {
          call += 1
          if (call === 1) {
            emitClose(1, null)
          } else {
            emitStdout(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { outcome: 'reset' } }))
          }
        }
      })
    )
    const home = homeWithAuth(chatgptAuth(NOW_SECONDS + 3600))
    await expect(
      consumeCodexRateLimitResetCredit({ codexHomePath: home, idempotencyKey: 'key-crash' })
    ).rejects.toThrow('Codex RPC process exited (exit code 1)')
    expect(httpFetch).not.toHaveBeenCalled()
    await expect(
      consumeCodexRateLimitResetCredit({ codexHomePath: home, idempotencyKey: 'key-crash' })
    ).resolves.toBe('reset')
  })
})

it('never sends a login unattended when its config names another endpoint', async () => {
  httpFetch.mockReset().mockResolvedValue(new Response('{}', { status: 500 }))
  spawn.mockReset()
  const read = async (config: string) => {
    const home = homeWithAuth(chatgptAuth(NOW_SECONDS + 3600))
    writeFileSync(join(home, 'config.toml'), config)
    await fetchCodexRateLimits({ codexHomePath: home, backendUsageOnly: 'plain' })
    return httpFetch.mock.calls.length
  }
  expect(await read('chatgpt_base_url = "https://gateway.example.test/api"')).toBe(0)
  expect(await read('')).toBe(1)
  expect(spawn).not.toHaveBeenCalled()
})
