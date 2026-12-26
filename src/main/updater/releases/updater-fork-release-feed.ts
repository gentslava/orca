import { app, net } from 'electron'
import { compareVersions, isValidVersion } from './updater-fallback'
import { FETCH_TIMEOUT_MS } from './updater-release-readiness'
import type { DatedReleaseTag } from './updater-release-delay'

export const FORK_MAC_PREVIEW_CERT_SHA1 = '1EBCB13BF9E57DE435BBDA0A79CB6FDD3D6AC2D3'
export const forkMacDmg = 'orca-macos-arm64.dmg'

const releasesUrl = 'https://github.com/gentslava/orca/releases'
const forkVersionSuffix = /[.-]local\.forkpreview\.\d+\.[0-9a-f]{1,12}$/
const signedForkVersionSuffix = /[.-]signed\.local\.forkpreview\.\d+\.[0-9a-f]{1,12}$/
const tagPattern = /^personal-[1-9]\d*-[1-9]\d*$/
const zipPattern = /^Orca-(.+)-arm64-mac\.zip$/
const sha256DigestPattern = /^sha256:[a-f0-9]{64}$/

export type ForkMacReleaseAsset = {
  name: string
  url: string
  digest: string | null
  size: number
}

export type ForkMacReleaseOffer = DatedReleaseTag & {
  zip: ForkMacReleaseAsset
  dmg: ForkMacReleaseAsset
  buildInfo: ForkMacReleaseAsset
  sha256Sums: ForkMacReleaseAsset
  releaseVerification: ForkMacReleaseAsset
  appTreeManifest: ForkMacReleaseAsset
}

export function isPersonalForkBuild(): boolean {
  return forkVersionSuffix.test(app.getVersion())
}

export function isForkMacBuild(): boolean {
  return (
    app.isPackaged &&
    process.platform === 'darwin' &&
    process.arch === 'arm64' &&
    isPersonalForkBuild()
  )
}

export function isForkMacUpdateBuild(): boolean {
  return isForkMacBuild() && signedForkVersionSuffix.test(app.getVersion())
}

export function isForkMacPreviewUpdateBuild(): boolean {
  return isForkMacBuild() && !isForkMacUpdateBuild()
}

export function forkReleasePage(tag: string): string {
  return `${releasesUrl}/tag/${tag}`
}

export function forkReleaseDownloadUrl(tag: string): string {
  return `${releasesUrl}/download/${tag}`
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseUploadedAssets(
  rawAssets: unknown[],
  assetBase: string
): Map<string, ForkMacReleaseAsset> {
  const byName = new Map<string, ForkMacReleaseAsset>()
  for (const asset of rawAssets) {
    if (
      !isObject(asset) ||
      typeof asset.name !== 'string' ||
      asset.state !== 'uploaded' ||
      asset.browser_download_url !== `${assetBase}/${asset.name}`
    ) {
      continue
    }
    const digest =
      typeof asset.digest === 'string' && sha256DigestPattern.test(asset.digest)
        ? asset.digest
        : null
    const size =
      typeof asset.size === 'number' && Number.isFinite(asset.size) && asset.size >= 0
        ? asset.size
        : 0
    byName.set(asset.name, { name: asset.name, url: asset.browser_download_url, digest, size })
  }
  return byName
}

export function parseForkMacReleases(
  data: unknown,
  currentVersion: string,
  requireSigned: false
): ForkMacReleaseOffer[]
export function parseForkMacReleases(
  data: unknown,
  currentVersion: string,
  requireSigned?: true
): DatedReleaseTag[]
export function parseForkMacReleases(
  data: unknown,
  currentVersion: string,
  requireSigned: boolean
): (DatedReleaseTag | ForkMacReleaseOffer)[]
export function parseForkMacReleases(
  data: unknown,
  currentVersion: string,
  requireSigned = true
): (DatedReleaseTag | ForkMacReleaseOffer)[] {
  if (!Array.isArray(data)) {
    throw new Error('Invalid GitHub fork release list')
  }
  const updates: (DatedReleaseTag | ForkMacReleaseOffer)[] = []
  for (const entry of data) {
    if (
      !isObject(entry) ||
      entry.draft !== false ||
      typeof entry.tag_name !== 'string' ||
      !tagPattern.test(entry.tag_name) ||
      typeof entry.published_at !== 'string' ||
      !Array.isArray(entry.assets)
    ) {
      continue
    }
    const tag = entry.tag_name
    const releasedAt = Date.parse(entry.published_at)
    const assets = parseUploadedAssets(entry.assets, forkReleaseDownloadUrl(tag))
    const zipEntries: { version: string; asset: ForkMacReleaseAsset }[] = []
    for (const [name, asset] of assets) {
      const version = zipPattern.exec(name)?.[1]
      if (version && forkVersionSuffix.test(version) && isValidVersion(version)) {
        zipEntries.push({ version, asset })
      }
    }
    if (
      !Number.isFinite(releasedAt) ||
      zipEntries.length !== 1 ||
      compareVersions(zipEntries[0].version, currentVersion) <= 0
    ) {
      continue
    }
    const { version, asset: zip } = zipEntries[0]
    if (requireSigned) {
      if (!assets.has('latest-mac.yml') || !signedForkVersionSuffix.test(version)) {
        continue
      }
      updates.push({ tag, version, releasedAt })
      continue
    }
    const dmg = assets.get(forkMacDmg)
    const buildInfo = assets.get('build-info.json')
    const sha256Sums = assets.get('SHA256SUMS')
    const releaseVerification = assets.get('release-verification.json')
    const appTreeManifest = assets.get('app-tree-manifest.json')
    if (!dmg || !buildInfo || !sha256Sums || !releaseVerification || !appTreeManifest) {
      continue
    }
    updates.push({
      tag,
      version,
      releasedAt,
      zip,
      dmg,
      buildInfo,
      sha256Sums,
      releaseVerification,
      appTreeManifest
    })
  }
  return updates.sort((left, right) => compareVersions(right.version, left.version))
}

export async function fetchForkMacReleases(
  currentVersion: string,
  requireSigned: false
): Promise<ForkMacReleaseOffer[]>
export async function fetchForkMacReleases(
  currentVersion: string,
  requireSigned?: true
): Promise<DatedReleaseTag[]>
export async function fetchForkMacReleases(
  currentVersion: string,
  requireSigned: boolean
): Promise<(DatedReleaseTag | ForkMacReleaseOffer)[]>
export async function fetchForkMacReleases(
  currentVersion: string,
  requireSigned = true
): Promise<(DatedReleaseTag | ForkMacReleaseOffer)[]> {
  const response = await net.fetch(
    'https://api.github.com/repos/gentslava/orca/releases?per_page=100',
    {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'orca-fork-updater'
      },
      redirect: 'error',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    }
  )
  if (!response.ok) {
    throw new Error(`Fork release list returned HTTP ${response.status}`)
  }
  return parseForkMacReleases(await response.json(), currentVersion, requireSigned)
}
