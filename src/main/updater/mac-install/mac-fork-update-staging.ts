import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { release as osRelease } from 'node:os'
import { join } from 'node:path'
import { forkReleasePage, type ForkMacReleaseOffer } from '../releases/updater-fork-release-feed'
import { runMacTool, type MacToolRunner } from './mac-fork-update-preflight'
import {
  fetchVerifiedMetadataAsset,
  streamVerifiedZip,
  type ForkFetchLike
} from './mac-fork-update-transport'
import { validateForkReleaseMetadata, verifyStagedForkApp } from './mac-fork-update-verify'

export type { ForkFetchLike } from './mac-fork-update-transport'
export { assertAllowedForkDownloadUrl, fetchAllowedForkResponse } from './mac-fork-update-transport'

const STALE_STAGING_AGE_MS = 24 * 60 * 60 * 1000
const STAGE_DIR_PATTERN = /^personal-\d+-\d+-(\d+)-[a-f0-9]+$/

export type StagedForkMacUpdate = {
  tag: string
  version: string
  commit: string
  releaseUrl: string
  stageRootDir: string
  stagedAppPath: string
  expectedAppAsarSha256: string
  expectedExecutableSha256: string
}

export type StageForkUpdateOptions = {
  currentVersion?: string
  darwinRelease?: string
  cacheRoot?: string
  runningProtocol?: number
  onProgress?: (percent: number) => void
  fetchImpl?: ForkFetchLike
  runTool?: MacToolRunner
  signal?: AbortSignal
}

export function getForkUpdatesCacheRoot(): string {
  return join(app.getPath('userData'), '..', '..', 'Caches', 'com.stablyai.orca', 'fork-updates')
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false
  }
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
    return code === 'EPERM'
  }
}

export async function sweepStaleForkUpdateStagingDirs(
  cacheRoot = getForkUpdatesCacheRoot(),
  nowMs = Date.now()
): Promise<void> {
  let entries: string[]
  try {
    entries = await readdir(cacheRoot)
  } catch {
    return
  }
  for (const name of entries) {
    const match = STAGE_DIR_PATTERN.exec(name)
    if (!match || isPidAlive(Number.parseInt(match[1], 10))) {
      continue
    }
    const entryPath = join(cacheRoot, name)
    try {
      const info = await stat(entryPath)
      if (nowMs - info.mtimeMs >= STALE_STAGING_AGE_MS) {
        await rm(entryPath, { recursive: true, force: true })
      }
    } catch {
      // Best-effort startup cleanup.
    }
  }
}

export async function stageForkMacUpdate(
  offer: ForkMacReleaseOffer,
  options: StageForkUpdateOptions = {}
): Promise<StagedForkMacUpdate> {
  const currentVersion = options.currentVersion ?? app.getVersion()
  const darwinRelease = options.darwinRelease ?? osRelease()
  const cacheRoot = options.cacheRoot ?? getForkUpdatesCacheRoot()
  const runTool = options.runTool ?? runMacTool

  const [buildInfoBuf, sha256SumsBuf, releaseVerificationBuf, appTreeManifestBuf] =
    await Promise.all([
      fetchVerifiedMetadataAsset(offer.buildInfo, options.fetchImpl, options.signal),
      fetchVerifiedMetadataAsset(offer.sha256Sums, options.fetchImpl, options.signal),
      fetchVerifiedMetadataAsset(offer.releaseVerification, options.fetchImpl, options.signal),
      fetchVerifiedMetadataAsset(offer.appTreeManifest, options.fetchImpl, options.signal)
    ])

  const buildInfoRaw: unknown = JSON.parse(buildInfoBuf.toString('utf8'))
  const releaseVerificationRaw: unknown = JSON.parse(releaseVerificationBuf.toString('utf8'))
  const appTreeManifestRaw: unknown = JSON.parse(appTreeManifestBuf.toString('utf8'))
  const metadata = validateForkReleaseMetadata({
    offer,
    currentVersion,
    darwinRelease,
    buildInfoRaw,
    releaseVerificationRaw,
    sha256SumsText: sha256SumsBuf.toString('utf8'),
    appTreeManifestRaw,
    runningProtocol: options.runningProtocol
  })

  const stageRootDir = join(cacheRoot, `${offer.tag}-${process.pid}-${randomUUID().slice(0, 8)}`)
  const extractDir = join(stageRootDir, 'extracted')
  const zipPath = join(stageRootDir, offer.zip.name)

  try {
    await mkdir(stageRootDir, { recursive: true, mode: 0o700 })
    await chmod(stageRootDir, 0o700)
    await mkdir(extractDir, { mode: 0o700 })

    await streamVerifiedZip({
      asset: offer.zip,
      expectedSha256: metadata.zipSha256,
      zipPath,
      fetchImpl: options.fetchImpl,
      signal: options.signal,
      onProgress: options.onProgress
    })

    options.onProgress?.(96)
    await runTool('/usr/bin/ditto', ['-x', '-k', '--noqtn', zipPath, extractDir])
    await rm(zipPath, { force: true })

    options.onProgress?.(98)
    const appEntries = (await readdir(extractDir)).filter((name) => name.endsWith('.app'))
    if (appEntries.length !== 1 || appEntries[0] !== 'Orca.app') {
      throw new Error(`Expected exactly Orca.app in archive, got ${appEntries.join(', ')}`)
    }
    const stagedAppPath = join(extractDir, 'Orca.app')
    const appStat = await lstat(stagedAppPath)
    if (appStat.isSymbolicLink() || !appStat.isDirectory()) {
      throw new Error('Extracted Orca.app is not a real directory.')
    }

    await verifyStagedForkApp({ stagedAppPath, metadata, darwinRelease, runTool })
    options.onProgress?.(99)

    return {
      tag: offer.tag,
      version: metadata.version,
      commit: metadata.commit,
      releaseUrl: forkReleasePage(offer.tag),
      stageRootDir,
      stagedAppPath,
      expectedAppAsarSha256: metadata.appAsarSha256,
      expectedExecutableSha256: metadata.executableSha256
    }
  } catch (error) {
    await rm(stageRootDir, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}
