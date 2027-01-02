import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { fetchAllowedForkResponse, type ForkNetRequestFactory } from './mac-fork-update-transport'

class FakeNetResponse extends EventEmitter {
  constructor(
    readonly statusCode: number,
    readonly headers: Record<string, string | string[]>
  ) {
    super()
  }
}

class FakeNetRequest extends EventEmitter {
  readonly headers = new Map<string, string>()
  followRedirect = vi.fn()
  abort = vi.fn(() => {
    this.emit('abort')
  })
  end = vi.fn(() => {
    this.onEnd?.(this)
  })

  constructor(private readonly onEnd?: (request: FakeNetRequest) => void) {
    super()
  }

  setHeader(name: string, value: string): void {
    this.headers.set(name, value)
  }
}

function makeFactory(onEnd: (request: FakeNetRequest, url: string) => void): {
  requests: FakeNetRequest[]
  factory: ForkNetRequestFactory
} {
  const requests: FakeNetRequest[] = []
  const factory: ForkNetRequestFactory = (options) => {
    expect(options.method).toBe('GET')
    expect(options.redirect).toBe('manual')
    const request = new FakeNetRequest((req) => onEnd(req, options.url))
    requests.push(request)
    return request
  }
  return { requests, factory }
}

describe('fetchAllowedForkResponse Electron net.request transport', () => {
  it('follows allowed GitHub redirects via followRedirect and streams response body', async () => {
    const startUrl =
      'https://github.com/gentslava/orca/releases/download/personal-1-1/Orca-arm64-mac.zip'
    const cdnUrl = 'https://release-assets.githubusercontent.com/asset/Orca-arm64-mac.zip'
    const { requests, factory } = makeFactory((req) => {
      queueMicrotask(() => {
        req.emit('redirect', 302, 'GET', cdnUrl, { location: [cdnUrl] })
        const res = new FakeNetResponse(200, {
          'content-type': 'application/octet-stream',
          'x-multi': ['a', 'b']
        })
        req.emit('response', res)
        res.emit('data', Buffer.from('hello '))
        res.emit('data', Buffer.from('world'))
        res.emit('end')
      })
    })

    const response = await fetchAllowedForkResponse(startUrl, { requestImpl: factory })
    expect(requests).toHaveLength(1)
    expect(requests[0]?.headers.get('User-Agent')).toBe('orca-fork-updater')
    expect(requests[0]?.followRedirect).toHaveBeenCalledTimes(1)
    expect(requests[0]?.abort).not.toHaveBeenCalled()
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/octet-stream')
    expect(response.headers.get('x-multi')).toBe('a, b')
    expect(await response.text()).toBe('hello world')
  })

  it('aborts redirects to untrusted hosts without calling followRedirect', async () => {
    const startUrl = 'https://github.com/gentslava/orca/releases/download/personal-1-1/Orca.zip'
    const { requests, factory } = makeFactory((req) => {
      queueMicrotask(() => {
        req.emit('redirect', 302, 'GET', 'https://evil.example.com/Orca.zip', {})
      })
    })

    await expect(fetchAllowedForkResponse(startUrl, { requestImpl: factory })).rejects.toThrow(
      'untrusted URL host'
    )
    expect(requests[0]?.followRedirect).not.toHaveBeenCalled()
    expect(requests[0]?.abort).toHaveBeenCalledTimes(1)
  })

  it('aborts when redirects exceed MAX_REDIRECTS', async () => {
    const startUrl = 'https://github.com/gentslava/orca/releases/download/personal-1-1/Orca.zip'
    const { requests, factory } = makeFactory((req) => {
      queueMicrotask(() => {
        for (let hop = 0; hop < 6; hop += 1) {
          req.emit('redirect', 302, 'GET', `https://objects.githubusercontent.com/hop-${hop}`, {})
        }
      })
    })

    await expect(fetchAllowedForkResponse(startUrl, { requestImpl: factory })).rejects.toThrow(
      'Too many redirects'
    )
    expect(requests[0]?.followRedirect).toHaveBeenCalledTimes(5)
    expect(requests[0]?.abort).toHaveBeenCalledTimes(1)
  })

  it('aborts the underlying request when AbortSignal fires before response or mid-stream', async () => {
    const startUrl = 'https://github.com/gentslava/orca/releases/download/personal-1-1/Orca.zip'
    const preAbort = new AbortController()
    const pre = makeFactory(() => {})
    const prePromise = fetchAllowedForkResponse(startUrl, {
      requestImpl: pre.factory,
      signal: preAbort.signal
    })
    preAbort.abort()
    await expect(prePromise).rejects.toMatchObject({ name: 'AbortError' })
    expect(pre.requests[0]?.abort).toHaveBeenCalledTimes(1)

    const midAbort = new AbortController()
    let activeRes!: FakeNetResponse
    const mid = makeFactory((req) => {
      queueMicrotask(() => {
        activeRes = new FakeNetResponse(200, {})
        req.emit('response', activeRes)
        activeRes.emit('data', Buffer.from('part'))
      })
    })
    const response = await fetchAllowedForkResponse(startUrl, {
      requestImpl: mid.factory,
      signal: midAbort.signal
    })
    const reader = response.body!.getReader()
    const first = await reader.read()
    expect(Buffer.from(first.value!).toString()).toBe('part')
    midAbort.abort()
    await expect(reader.read()).rejects.toMatchObject({ name: 'AbortError' })
    expect(mid.requests[0]?.abort).toHaveBeenCalledTimes(1)
  })
})
