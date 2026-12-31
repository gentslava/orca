import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import type { ForkMacReleaseAsset } from '../releases/updater-fork-release-feed'
import {
  fetchViaElectronNetRequest,
  type ForkNetRequestFactory,
  type ForkNetRequestLike,
  type ForkNetResponseLike
} from './mac-fork-net-request'
import { sha256Buffer } from './mac-fork-update-verify'

export type { ForkNetRequestFactory, ForkNetRequestLike, ForkNetResponseLike }

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com'
])
const MAX_METADATA_BYTES = 16 * 1024 * 1024
const CHUNK_STALL_TIMEOUT_MS = 30_000
const MAX_REDIRECTS = 5
const PROGRESS_THROTTLE_MS = 100

export type ForkFetchLike = (url: string, init?: RequestInit) => Promise<Response>

export function assertAllowedForkDownloadUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl)
  if (parsed.protocol !== 'https:' || !ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname)) {
    throw new Error(`Blocked download from untrusted URL host: ${parsed.hostname}`)
  }
  return parsed
}

export async function fetchAllowedForkResponse(
  rawUrl: string,
  options: {
    fetchImpl?: ForkFetchLike
    requestImpl?: ForkNetRequestFactory
    signal?: AbortSignal
  } = {}
): Promise<Response> {
  if (!options.fetchImpl) {
    return fetchViaElectronNetRequest(rawUrl, {
      maxRedirects: MAX_REDIRECTS,
      validateUrl: assertAllowedForkDownloadUrl,
      requestImpl: options.requestImpl,
      signal: options.signal
    })
  }
  const fetchImpl = options.fetchImpl
  let currentUrl = assertAllowedForkDownloadUrl(rawUrl).toString()

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetchImpl(currentUrl, {
      headers: { 'User-Agent': 'orca-fork-updater' },
      redirect: 'manual',
      signal: options.signal
    })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location || hop === MAX_REDIRECTS) {
        throw new Error(`Download redirect failed (${response.status}).`)
      }
      currentUrl = assertAllowedForkDownloadUrl(new URL(location, currentUrl).toString()).toString()
      continue
    }
    if (!response.ok) {
      throw new Error(`Download failed with HTTP ${response.status}.`)
    }
    return response
  }
  throw new Error('Too many redirects while downloading fork release.')
}

export async function fetchVerifiedMetadataAsset(
  asset: ForkMacReleaseAsset,
  fetchImpl?: ForkFetchLike,
  signal?: AbortSignal
): Promise<Buffer> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), CHUNK_STALL_TIMEOUT_MS)
  const onParentAbort = (): void => controller.abort()
  signal?.addEventListener('abort', onParentAbort, { once: true })
  try {
    const response = await fetchAllowedForkResponse(asset.url, {
      fetchImpl,
      signal: controller.signal
    })
    const arrayBuffer = await response.arrayBuffer()
    if (arrayBuffer.byteLength > MAX_METADATA_BYTES) {
      throw new Error(`Metadata asset ${asset.name} exceeded size limit.`)
    }
    const bytes = Buffer.from(arrayBuffer)
    if (asset.digest !== null && `sha256:${sha256Buffer(bytes)}` !== asset.digest) {
      throw new Error(`Metadata asset digest mismatch: ${asset.name}`)
    }
    return bytes
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onParentAbort)
  }
}

export async function streamVerifiedZip(params: {
  asset: ForkMacReleaseAsset
  expectedSha256: string
  zipPath: string
  fetchImpl?: ForkFetchLike
  signal?: AbortSignal
  onProgress?: (percent: number) => void
}): Promise<void> {
  const { asset, expectedSha256, zipPath, fetchImpl, signal, onProgress } = params
  const controller = new AbortController()
  const onParentAbort = (): void => controller.abort()
  signal?.addEventListener('abort', onParentAbort, { once: true })

  let stallTimer: ReturnType<typeof setTimeout> | null = null
  const resetStallTimer = (): void => {
    if (stallTimer) {
      clearTimeout(stallTimer)
    }
    stallTimer = setTimeout(() => controller.abort(), CHUNK_STALL_TIMEOUT_MS)
  }

  const writer = createWriteStream(zipPath, { mode: 0o600 })
  const hash = createHash('sha256')
  let received = 0
  let lastProgressAt = 0
  let lastPercent = -1

  try {
    resetStallTimer()
    const response = await fetchAllowedForkResponse(asset.url, {
      fetchImpl,
      signal: controller.signal
    })
    const headerLength = Number.parseInt(response.headers.get('content-length') ?? '', 10)
    const total =
      asset.size > 0
        ? asset.size
        : Number.isFinite(headerLength) && headerLength > 0
          ? headerLength
          : 0
    const body = response.body
    if (!body) {
      throw new Error('Download response had no body stream.')
    }
    const reader = body.getReader()
    for (;;) {
      resetStallTimer()
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      if (!value || value.byteLength === 0) {
        continue
      }
      hash.update(value)
      received += value.byteLength
      if (!writer.write(value)) {
        await new Promise<void>((resolve, reject) => {
          writer.once('drain', resolve)
          writer.once('error', reject)
        })
      }
      const now = Date.now()
      const percent = total > 0 ? Math.min(95, Math.floor((received / total) * 95)) : 0
      if (percent !== lastPercent && now - lastProgressAt >= PROGRESS_THROTTLE_MS) {
        lastProgressAt = now
        lastPercent = percent
        onProgress?.(percent)
      }
    }
    await new Promise<void>((resolve, reject) => {
      writer.end((err?: Error | null) => (err ? reject(err) : resolve()))
    })
  } catch (error) {
    writer.destroy()
    throw error
  } finally {
    if (stallTimer) {
      clearTimeout(stallTimer)
    }
    signal?.removeEventListener('abort', onParentAbort)
  }

  if (asset.size > 0 && received !== asset.size) {
    throw new Error(`Downloaded ZIP size mismatch: expected ${asset.size}, got ${received}.`)
  }
  const actualSha = hash.digest('hex')
  if (actualSha !== expectedSha256) {
    throw new Error('Downloaded ZIP SHA-256 does not match verified release.')
  }
  onProgress?.(95)
}
