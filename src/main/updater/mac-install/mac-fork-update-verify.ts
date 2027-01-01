import { dirname, join, relative, resolve, sep } from 'node:path'
import { lstat, readdir, readlink, readUtf8File } from '../../filesystem/asar-transparent-fs'
import { PROTOCOL_VERSION } from '../../daemon/protocol/daemon-protocol-version'
import { isDaemonProtocolDowngrade } from '../../../shared/updater/daemon-protocol-downgrade'
import { darwinVersionForMacos } from '../../../shared/updater/requirements/macos-darwin-floor'
import {
  updaterCodedMessage,
  type UpdaterCodedMessage
} from '../../../shared/updater/updater-failure-copy'
import {
  FORK_MAC_PREVIEW_CERT_SHA1,
  type ForkMacReleaseOffer
} from '../releases/updater-fork-release-feed'
import {
  expectedPinnedLeafRequirement,
  ORCA_MAC_BUNDLE_ID,
  runMacTool,
  sha256Buffer,
  sha256File,
  type MacToolRunner
} from './mac-fork-update-preflight'

export { sha256Buffer, sha256File } from './mac-fork-update-preflight'

const SHA256_HEX = /^[a-f0-9]{64}$/
const COMMIT_HEX = /^[a-f0-9]{40}$/

const PINNED_TARGETS: readonly (readonly [string, string])[] = [
  ['', ORCA_MAC_BUNDLE_ID],
  ['Contents/Resources/Orca Computer Use.app', 'com.stablyai.orca.computer-use'],
  ['Contents/Resources/Orca Menu Bar.app', 'com.stablyai.orca.menu-bar'],
  ['Contents/Helpers/Orca Agents.app', ORCA_MAC_BUNDLE_ID],
  ['Contents/Frameworks/Orca Helper.app', 'com.stablyai.orca.helper'],
  ['Contents/Frameworks/Orca Helper (GPU).app', 'com.stablyai.orca.helper.GPU'],
  ['Contents/Frameworks/Orca Helper (Plugin).app', 'com.stablyai.orca.helper.Plugin'],
  ['Contents/Frameworks/Orca Helper (Renderer).app', 'com.stablyai.orca.helper.Renderer'],
  ['Contents/Helpers/Orca Agents.app/Contents/MacOS/orca-terminal-host', ORCA_MAC_BUNDLE_ID],
  ['Contents/MacOS/orca-notification-status', ORCA_MAC_BUNDLE_ID],
  ['Contents/MacOS/orca-keyboard-layout', 'orca-keyboard-layout']
]

export class ForkUpdateCodedError extends Error {
  constructor(readonly coded: UpdaterCodedMessage) {
    super(coded.message)
    this.name = 'ForkUpdateCodedError'
  }
}

export type VerifiedForkMetadata = {
  commit: string
  version: string
  zipSha256: string
  appAsarSha256: string
  executableSha256: string
  treeSha256: string
  minimumMacosVersion?: string
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function isCurrentDarwinSatisfyingMacosFloor(
  minimumMacosVersion: string,
  darwinRelease: string
): boolean {
  const minimum = darwinVersionForMacos(minimumMacosVersion)
    .split('.')
    .map((part) => Number.parseInt(part, 10))
  const current = darwinRelease.split('.').map((part) => Number.parseInt(part, 10))
  if (!minimum.every(Number.isInteger) || !current.every(Number.isInteger)) {
    return false
  }
  for (let index = 0; index < minimum.length; index += 1) {
    const diff = (current[index] ?? 0) - (minimum[index] ?? 0)
    if (diff !== 0) {
      return diff > 0
    }
  }
  return true
}

function findSha256SumEntry(sha256SumsText: string, filename: string): string | null {
  for (const line of sha256SumsText.split(/\r?\n/)) {
    const match = /^([a-f0-9]{64})  (.+)$/.exec(line.trim())
    if (match && match[2] === filename) {
      return match[1]
    }
  }
  return null
}

export function validateForkReleaseMetadata(params: {
  offer: ForkMacReleaseOffer
  currentVersion: string
  darwinRelease: string
  buildInfoRaw: unknown
  releaseVerificationRaw: unknown
  sha256SumsText: string
  appTreeManifestRaw: unknown
  runningProtocol?: number
}): VerifiedForkMetadata {
  const {
    offer,
    currentVersion,
    darwinRelease,
    buildInfoRaw,
    releaseVerificationRaw,
    sha256SumsText,
    appTreeManifestRaw
  } = params
  if (!isObject(buildInfoRaw) || !isObject(releaseVerificationRaw)) {
    throw new Error('Release metadata JSON is invalid.')
  }
  if (releaseVerificationRaw.verified !== true) {
    throw new Error('Release verification receipt is not marked verified.')
  }
  const { commit, fingerprint } = buildInfoRaw
  if (
    typeof commit !== 'string' ||
    !COMMIT_HEX.test(commit) ||
    typeof fingerprint !== 'string' ||
    !SHA256_HEX.test(fingerprint) ||
    releaseVerificationRaw.commit !== commit ||
    releaseVerificationRaw.fingerprint !== fingerprint
  ) {
    throw new Error('Release verification receipt does not match build-info provenance.')
  }
  if (
    buildInfoRaw.architecture !== 'arm64' ||
    buildInfoRaw.version !== offer.version ||
    !offer.version.endsWith(`.${commit.slice(0, 12)}`)
  ) {
    throw new Error('Release build-info version, commit, or architecture mismatch.')
  }
  if (buildInfoRaw.previewCertificate !== FORK_MAC_PREVIEW_CERT_SHA1 || buildInfoRaw.macosTeamId) {
    throw new Error('Release does not match the pinned fork preview signing certificate.')
  }
  const compat = isObject(buildInfoRaw.compatibilityContract)
    ? buildInfoRaw.compatibilityContract
    : null
  const targetProtocol =
    compat && typeof compat.daemonProtocolVersion === 'number' ? compat.daemonProtocolVersion : null
  if (
    isDaemonProtocolDowngrade({
      runningVersion: currentVersion,
      runningProtocol: params.runningProtocol ?? PROTOCOL_VERSION,
      targetVersion: offer.version,
      targetProtocol
    })
  ) {
    throw new ForkUpdateCodedError(updaterCodedMessage('daemonProtocolDowngrade'))
  }
  const validation = isObject(buildInfoRaw.validation) ? buildInfoRaw.validation : null
  const unpacked = validation && isObject(validation.unpacked) ? validation.unpacked : null
  const archives = validation && Array.isArray(validation.archives) ? validation.archives : null
  const zipArchive = archives?.find((entry) => isObject(entry) && entry.file === offer.zip.name)
  const zipSha256 =
    isObject(zipArchive) && typeof zipArchive.sha256 === 'string' ? zipArchive.sha256 : null
  if (
    !zipSha256 ||
    !SHA256_HEX.test(zipSha256) ||
    findSha256SumEntry(sha256SumsText, offer.zip.name) !== zipSha256
  ) {
    throw new Error('SHA256SUMS does not match build-info.json for the macOS ZIP archive.')
  }
  if (offer.zip.digest !== null && offer.zip.digest !== `sha256:${zipSha256}`) {
    throw new Error('GitHub API digest does not match SHA256SUMS for the macOS ZIP archive.')
  }
  const appAsarSha256 = unpacked?.appAsarSha256
  const executableSha256 = unpacked?.executableSha256
  const treeSha256 = unpacked?.treeSha256
  if (
    typeof appAsarSha256 !== 'string' ||
    !SHA256_HEX.test(appAsarSha256) ||
    typeof executableSha256 !== 'string' ||
    !SHA256_HEX.test(executableSha256) ||
    typeof treeSha256 !== 'string' ||
    !SHA256_HEX.test(treeSha256)
  ) {
    throw new Error('Release build-info.json is missing unpacked bundle hashes.')
  }
  if (
    !Array.isArray(appTreeManifestRaw) ||
    sha256Buffer(Buffer.from(JSON.stringify(appTreeManifestRaw), 'utf8')) !== treeSha256
  ) {
    throw new Error('app-tree-manifest.json does not match build-info treeSha256.')
  }
  const minimumMacosVersion =
    typeof unpacked?.minimumMacosVersion === 'string' ? unpacked.minimumMacosVersion : undefined
  if (
    minimumMacosVersion &&
    !isCurrentDarwinSatisfyingMacosFloor(minimumMacosVersion, darwinRelease)
  ) {
    throw new Error(`This release requires macOS ${minimumMacosVersion} or newer.`)
  }
  return {
    commit,
    version: offer.version,
    zipSha256,
    appAsarSha256,
    executableSha256,
    treeSha256,
    minimumMacosVersion
  }
}

export async function assertZeroQuarantine(
  appPath: string,
  runTool: MacToolRunner = runMacTool
): Promise<void> {
  const { stdout, stderr } = await runTool('/usr/bin/xattr', ['-r', appPath])
  if (`${stdout}\n${stderr}`.includes('com.apple.quarantine')) {
    throw new Error('Quarantine attribute remained on staged Orca.app.')
  }
}

export async function verifyPinnedCodesignTarget(
  targetPath: string,
  expectedId: string,
  runTool: MacToolRunner = runMacTool
): Promise<void> {
  const requirement = expectedPinnedLeafRequirement(expectedId)
  await runTool('/usr/bin/codesign', ['--verify', '--strict', `-R=${requirement}`, targetPath])
  const dr = (await runTool('/usr/bin/codesign', ['-d', '-r-', targetPath])).stdout.trim()
  if (/\bcdhash\b/i.test(dr) || dr.toLowerCase() !== `designated => ${requirement}`.toLowerCase()) {
    throw new Error(`Pinned code signature mismatch on ${targetPath}`)
  }
}

export async function assertNoEscapingSymlinks(appRoot: string): Promise<void> {
  async function walk(directory: string): Promise<void> {
    for (const name of await readdir(directory)) {
      const fullPath = join(directory, name)
      const stat = await lstat(fullPath)
      if (stat.isSymbolicLink()) {
        const dest = relative(appRoot, resolve(dirname(fullPath), await readlink(fullPath)))
        if (dest === '..' || dest.startsWith(`..${sep}`)) {
          throw new Error(`Symlink escapes staged Orca.app: ${relative(appRoot, fullPath)}`)
        }
      } else if (stat.isDirectory()) {
        await walk(fullPath)
      }
    }
  }
  await walk(appRoot)
}

export async function verifyStagedForkApp(params: {
  stagedAppPath: string
  metadata: VerifiedForkMetadata
  darwinRelease: string
  runTool?: MacToolRunner
}): Promise<void> {
  const { stagedAppPath, metadata, darwinRelease } = params
  const runTool = params.runTool ?? runMacTool
  await runTool('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', stagedAppPath]).catch(() => {})
  await assertZeroQuarantine(stagedAppPath, runTool)

  const plistPath = join(stagedAppPath, 'Contents', 'Info.plist')
  const readPlist = async (key: string): Promise<string> =>
    (await runTool('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plistPath])).stdout.trim()
  if (
    (await readPlist('CFBundleIdentifier')) !== ORCA_MAC_BUNDLE_ID ||
    (await readPlist('CFBundleShortVersionString')) !== metadata.version ||
    (await readPlist('CFBundleExecutable')) !== 'Orca'
  ) {
    throw new Error('Staged Info.plist does not match expected fork release identity.')
  }
  const plistMinMacos = await readPlist('LSMinimumSystemVersion').catch(() => null)
  if (plistMinMacos && !isCurrentDarwinSatisfyingMacosFloor(plistMinMacos, darwinRelease)) {
    throw new Error(`Staged Orca.app requires macOS ${plistMinMacos} or newer.`)
  }
  const localBuildRaw = JSON.parse(
    await readUtf8File(join(stagedAppPath, 'Contents', 'Resources', 'orca-local-build.json'))
  ) as unknown
  if (
    !isObject(localBuildRaw) ||
    localBuildRaw.commit !== metadata.commit ||
    localBuildRaw.version !== metadata.version ||
    localBuildRaw.architecture !== 'arm64' ||
    localBuildRaw.appId !== ORCA_MAC_BUNDLE_ID
  ) {
    throw new Error('Staged orca-local-build.json does not match release provenance.')
  }
  if (
    (await sha256File(join(stagedAppPath, 'Contents', 'Resources', 'app.asar'))) !==
    metadata.appAsarSha256
  ) {
    throw new Error('Staged app.asar SHA-256 mismatch.')
  }
  if (
    (await sha256File(join(stagedAppPath, 'Contents', 'MacOS', 'Orca'))) !==
    metadata.executableSha256
  ) {
    throw new Error('Staged Contents/MacOS/Orca SHA-256 mismatch.')
  }
  await assertNoEscapingSymlinks(stagedAppPath)
  for (const [relPath, expectedId] of PINNED_TARGETS) {
    await verifyPinnedCodesignTarget(
      relPath ? join(stagedAppPath, relPath) : stagedAppPath,
      expectedId,
      runTool
    )
  }
  await runTool('/usr/bin/codesign', ['--verify', '--deep', '--strict', stagedAppPath])
}
