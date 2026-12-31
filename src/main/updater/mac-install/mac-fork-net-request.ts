import { net } from 'electron'
import { answerProxyLoginOnce } from '../../network/electron-proxy-credentials'
import { getMainHttpClient } from '../../network/http-client'

const NULL_BODY_STATUSES = new Set([204, 205])

export type ForkNetResponseLike = {
  statusCode: number
  headers: Record<string, string | string[]>
  on(event: 'data', listener: (chunk: Buffer) => void): unknown
  on(event: 'end', listener: () => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'aborted', listener: () => void): unknown
}

export type ForkNetRequestLike = {
  setHeader(name: string, value: string): void
  followRedirect(): void
  abort(): void
  end(): void
  on(
    event: 'redirect',
    listener: (
      statusCode: number,
      method: string,
      redirectUrl: string,
      responseHeaders: Record<string, string[]>
    ) => void
  ): unknown
  on(event: 'response', listener: (response: ForkNetResponseLike) => void): unknown
  on(
    event: 'login',
    listener: (
      authInfo: {
        isProxy: boolean
        scheme: string
        host: string
        port: number
        realm: string
      },
      callback: (username?: string, password?: string) => void
    ) => void
  ): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'abort', listener: () => void): unknown
}

export type ForkNetRequestFactory = (options: {
  method: 'GET'
  url: string
  redirect: 'manual'
}) => ForkNetRequestLike

function createAbortError(signal?: AbortSignal): Error {
  const reason: unknown = signal?.reason
  if (reason instanceof Error) {
    return reason
  }
  const error = new Error('Download aborted.')
  error.name = 'AbortError'
  return error
}

function toWebHeaders(raw: Record<string, string | string[]>): Headers {
  const headers = new Headers()
  for (const [name, value] of Object.entries(raw)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(name, item)
      }
    } else {
      headers.append(name, value)
    }
  }
  return headers
}

// Why: Electron's net.fetch cancels redirect:'manual' 3xx responses because it never calls followRedirect().
export function fetchViaElectronNetRequest(
  rawUrl: string,
  options: {
    maxRedirects: number
    validateUrl: (url: string) => URL
    requestImpl?: ForkNetRequestFactory
    signal?: AbortSignal
  }
): Promise<Response> {
  if (options.signal?.aborted) {
    return Promise.reject(createAbortError(options.signal))
  }
  const requestImpl = options.requestImpl ?? ((opts) => net.request(opts))
  let currentUrl = options.validateUrl(rawUrl).toString()

  return new Promise((resolve, reject) => {
    const request = requestImpl({ method: 'GET', url: currentUrl, redirect: 'manual' })
    const proxySession = getMainHttpClient().proxySession()
    if (proxySession) {
      answerProxyLoginOnce(request, proxySession)
    }
    request.setHeader('User-Agent', 'orca-fork-updater')

    let settled = false
    let aborted = false
    let hopCount = 0
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null
    let streamClosed = false

    const safeAbort = (): void => {
      if (aborted) {
        return
      }
      aborted = true
      try {
        request.abort()
      } catch {
        // The request may already have been cancelled by Electron.
      }
    }
    const removeAbortListener = (): void => {
      options.signal?.removeEventListener('abort', onAbort)
    }
    const failBeforeResponse = (error: unknown): void => {
      if (settled) {
        return
      }
      settled = true
      removeAbortListener()
      safeAbort()
      reject(error instanceof Error ? error : new Error(String(error)))
    }
    const finishStream = (error?: unknown): void => {
      if (streamClosed) {
        return
      }
      streamClosed = true
      removeAbortListener()
      if (!streamController) {
        return
      }
      try {
        if (error !== undefined) {
          streamController.error(error instanceof Error ? error : new Error(String(error)))
        } else {
          streamController.close()
        }
      } catch {
        // Stream may already be errored or cancelled by the consumer.
      }
    }
    const onAbort = (): void => {
      const error = createAbortError(options.signal)
      safeAbort()
      if (!settled) {
        failBeforeResponse(error)
        return
      }
      finishStream(error)
    }

    options.signal?.addEventListener('abort', onAbort, { once: true })

    request.on('redirect', (_statusCode, _method, redirectUrl) => {
      if (settled) {
        return
      }
      hopCount += 1
      if (hopCount > options.maxRedirects) {
        failBeforeResponse(new Error('Too many redirects while downloading fork release.'))
        return
      }
      let nextUrl: string
      try {
        nextUrl = options.validateUrl(new URL(redirectUrl, currentUrl).toString()).toString()
      } catch (error) {
        failBeforeResponse(error)
        return
      }
      currentUrl = nextUrl
      request.followRedirect()
    })

    request.on('response', (incoming) => {
      if (settled) {
        return
      }
      if (incoming.statusCode < 200 || incoming.statusCode >= 300) {
        failBeforeResponse(new Error(`Download failed with HTTP ${incoming.statusCode}.`))
        return
      }
      settled = true
      const headers = toWebHeaders(incoming.headers)
      if (NULL_BODY_STATUSES.has(incoming.statusCode)) {
        removeAbortListener()
        resolve(new Response(null, { status: incoming.statusCode, headers }))
        return
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller
          incoming.on('data', (chunk) => {
            if (!streamClosed && chunk.byteLength > 0) {
              controller.enqueue(new Uint8Array(chunk))
            }
          })
          incoming.on('end', () => finishStream())
          incoming.on('error', (error) => finishStream(error))
          incoming.on('aborted', () => finishStream(new Error('Download response was aborted.')))
        },
        cancel() {
          streamClosed = true
          removeAbortListener()
          safeAbort()
        }
      })
      resolve(new Response(stream, { status: incoming.statusCode, headers }))
    })

    request.on('error', (error) => {
      if (!settled) {
        failBeforeResponse(error)
        return
      }
      finishStream(error)
    })

    request.on('abort', () => {
      if (!settled) {
        failBeforeResponse(createAbortError(options.signal))
        return
      }
      finishStream(createAbortError(options.signal))
    })

    try {
      request.end()
    } catch (error) {
      failBeforeResponse(error)
    }
  })
}
