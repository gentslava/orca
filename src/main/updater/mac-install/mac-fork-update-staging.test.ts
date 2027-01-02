import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  FORK_MAC_PREVIEW_CERT_SHA1,
  type ForkMacReleaseOffer
} from '../releases/updater-fork-release-feed'
import {
  stageForkMacUpdate,
  sweepStaleForkUpdateStagingDirs,
  type ForkFetchLike
} from './mac-fork-update-staging'
import { ForkUpdateCodedError } from './mac-fork-update-verify'
import type { MacToolRunner } from './mac-fork-update-preflight'

vi.mock('electron', () => ({
  app: { getVersion: () => '1.4.322-local.forkpreview.100.111111111111', getPath: () => '/tmp' },
  net: { fetch: vi.fn() }
}))

const tempDirs: string[] = []
const FIXED_NOW_MS = 1_700_000_000_000
const COMMIT = 'a'.repeat(40)
const FINGERPRINT = 'b'.repeat(64)
const TARGET_VERSION = `1.4.323-local.forkpreview.101.${COMMIT.slice(0, 12)}`
const TAG = 'personal-999-1'
const ZIP_BYTES = Buffer.from('synthetic-zip-payload-bytes')
const ASAR_BYTES = Buffer.from('synthetic-asar-bytes')
const EXEC_BYTES = Buffer.from('synthetic-orca-binary')

function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

function buildFixture(
  overrides: {
    verified?: boolean
    previewCertificate?: string
    daemonProtocolVersion?: number
    minimumMacosVersion?: string
    zipBytes?: Buffer
    mutateSums?: boolean
  } = {}
) {
  const zipBytes = overrides.zipBytes ?? ZIP_BYTES
  const zipSha = sha256(ZIP_BYTES)
  const asarSha = sha256(ASAR_BYTES)
  const execSha = sha256(EXEC_BYTES)
  const manifest = [{ path: 'Contents/MacOS/Orca', type: 'file', sha256: execSha }]
  const treeSha = sha256(JSON.stringify(manifest))
  const zipName = `Orca-${TARGET_VERSION}-arm64-mac.zip`

  const buildInfo = {
    commit: COMMIT,
    version: TARGET_VERSION,
    architecture: 'arm64',
    fingerprint: FINGERPRINT,
    previewCertificate: overrides.previewCertificate ?? FORK_MAC_PREVIEW_CERT_SHA1,
    ...(overrides.daemonProtocolVersion !== undefined
      ? { compatibilityContract: { daemonProtocolVersion: overrides.daemonProtocolVersion } }
      : {}),
    validation: {
      schemaVersion: 1,
      unpacked: {
        appAsarSha256: asarSha,
        executableSha256: execSha,
        treeSha256: treeSha,
        ...(overrides.minimumMacosVersion
          ? { minimumMacosVersion: overrides.minimumMacosVersion }
          : {})
      },
      archives: [{ file: zipName, sha256: zipSha }]
    }
  }
  const releaseVerification = {
    verified: overrides.verified ?? true,
    commit: COMMIT,
    fingerprint: FINGERPRINT
  }
  const sha256Sums = `${overrides.mutateSums ? '0'.repeat(64) : zipSha}  ${zipName}\n`

  const buildInfoBuf = Buffer.from(JSON.stringify(buildInfo), 'utf8')
  const sumsBuf = Buffer.from(sha256Sums, 'utf8')
  const verifyBuf = Buffer.from(JSON.stringify(releaseVerification), 'utf8')
  const manifestBuf = Buffer.from(JSON.stringify(manifest), 'utf8')

  const base = `https://github.com/gentslava/orca/releases/download/${TAG}`
  const offer: ForkMacReleaseOffer = {
    tag: TAG,
    version: TARGET_VERSION,
    releasedAt: FIXED_NOW_MS,
    zip: {
      name: zipName,
      url: `${base}/${zipName}`,
      digest: `sha256:${zipSha}`,
      size: ZIP_BYTES.length
    },
    dmg: {
      name: 'orca-macos-arm64.dmg',
      url: `${base}/orca-macos-arm64.dmg`,
      digest: null,
      size: 10
    },
    buildInfo: {
      name: 'build-info.json',
      url: `${base}/build-info.json`,
      digest: `sha256:${sha256(buildInfoBuf)}`,
      size: buildInfoBuf.length
    },
    sha256Sums: {
      name: 'SHA256SUMS',
      url: `${base}/SHA256SUMS`,
      digest: `sha256:${sha256(sumsBuf)}`,
      size: sumsBuf.length
    },
    releaseVerification: {
      name: 'release-verification.json',
      url: `${base}/release-verification.json`,
      digest: `sha256:${sha256(verifyBuf)}`,
      size: verifyBuf.length
    },
    appTreeManifest: {
      name: 'app-tree-manifest.json',
      url: `${base}/app-tree-manifest.json`,
      digest: `sha256:${sha256(manifestBuf)}`,
      size: manifestBuf.length
    }
  }

  const payloads = new Map<string, Buffer>([
    [offer.buildInfo.url, buildInfoBuf],
    [offer.sha256Sums.url, sumsBuf],
    [offer.releaseVerification.url, verifyBuf],
    [offer.appTreeManifest.url, manifestBuf],
    ['https://objects.githubusercontent.com/release/orca.zip', zipBytes]
  ])

  const fetchImpl: ForkFetchLike = async (url) => {
    if (url === offer.zip.url) {
      return new Response(null, {
        status: 302,
        headers: { location: 'https://objects.githubusercontent.com/release/orca.zip' }
      })
    }
    const bytes = payloads.get(url)
    if (!bytes) {
      return new Response('not found', { status: 404 })
    }
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: { 'content-length': String(bytes.length) }
    })
  }

  return { offer, fetchImpl, asarSha, execSha }
}

function makeToolRunner(
  opts: {
    quarantineRemaining?: boolean
    codesignFail?: boolean
    escapeSymlink?: boolean
  } = {}
): MacToolRunner {
  return async (program, args) => {
    if (program === '/usr/bin/ditto') {
      const extractDir = args[4]
      const appDir = join(extractDir, 'Orca.app')
      await mkdir(join(appDir, 'Contents', 'MacOS'), { recursive: true })
      await mkdir(join(appDir, 'Contents', 'Resources'), { recursive: true })
      await writeFile(join(appDir, 'Contents', 'Resources', 'app.asar'), ASAR_BYTES)
      await writeFile(join(appDir, 'Contents', 'MacOS', 'Orca'), EXEC_BYTES)
      await writeFile(
        join(appDir, 'Contents', 'Resources', 'orca-local-build.json'),
        JSON.stringify({
          commit: COMMIT,
          version: TARGET_VERSION,
          architecture: 'arm64',
          appId: 'com.stablyai.orca'
        })
      )
      if (opts.escapeSymlink) {
        await symlink('/etc/hosts', join(appDir, 'Contents', 'Resources', 'escape'))
      }
      return { stdout: '', stderr: '' }
    }
    if (program === '/usr/bin/xattr') {
      if (args[0] === '-r' && opts.quarantineRemaining) {
        return { stdout: 'Orca.app: com.apple.quarantine\n', stderr: '' }
      }
      return { stdout: '', stderr: '' }
    }
    if (program === '/usr/libexec/PlistBuddy') {
      const key = args[1]
      if (key.includes('CFBundleIdentifier')) {
        return { stdout: 'com.stablyai.orca\n', stderr: '' }
      }
      if (key.includes('CFBundleShortVersionString')) {
        return { stdout: `${TARGET_VERSION}\n`, stderr: '' }
      }
      if (key.includes('CFBundleExecutable')) {
        return { stdout: 'Orca\n', stderr: '' }
      }
      if (key.includes('LSMinimumSystemVersion')) {
        return { stdout: '13.4\n', stderr: '' }
      }
    }
    if (program === '/usr/bin/codesign') {
      if (opts.codesignFail) {
        throw new Error('codesign verification failed')
      }
      if (args[0] === '-d' && args[1] === '-r-') {
        const target = args[2]
        let id = 'com.stablyai.orca'
        if (target.endsWith('Orca Computer Use.app')) {
          id = 'com.stablyai.orca.computer-use'
        } else if (target.endsWith('Orca Menu Bar.app')) {
          id = 'com.stablyai.orca.menu-bar'
        } else if (target.endsWith('Orca Helper.app')) {
          id = 'com.stablyai.orca.helper'
        } else if (target.endsWith('Orca Helper (GPU).app')) {
          id = 'com.stablyai.orca.helper.GPU'
        } else if (target.endsWith('Orca Helper (Plugin).app')) {
          id = 'com.stablyai.orca.helper.Plugin'
        } else if (target.endsWith('Orca Helper (Renderer).app')) {
          id = 'com.stablyai.orca.helper.Renderer'
        } else if (target.endsWith('orca-keyboard-layout')) {
          id = 'orca-keyboard-layout'
        }
        return {
          stdout: `designated => identifier "${id}" and certificate leaf = H"${FORK_MAC_PREVIEW_CERT_SHA1}"\n`,
          stderr: ''
        }
      }
      return { stdout: '', stderr: '' }
    }
    throw new Error(`Unexpected tool ${program} ${args.join(' ')}`)
  }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }
})

describe('macOS fork update staging and verification', () => {
  it('streams, verifies, extracts quarantine-free, and deletes the ZIP', async () => {
    const cacheRoot = await mkdtemp(join(tmpdir(), 'orca-stage-ok-'))
    tempDirs.push(cacheRoot)
    const { offer, fetchImpl, asarSha, execSha } = buildFixture()
    const progress: number[] = []

    const staged = await stageForkMacUpdate(offer, {
      cacheRoot,
      darwinRelease: '24.3.0',
      fetchImpl,
      runTool: makeToolRunner(),
      onProgress: (percent) => progress.push(percent)
    })

    expect(staged).toMatchObject({
      tag: TAG,
      version: TARGET_VERSION,
      commit: COMMIT,
      expectedAppAsarSha256: asarSha,
      expectedExecutableSha256: execSha
    })
    expect(existsSync(staged.stagedAppPath)).toBe(true)
    expect(existsSync(join(staged.stageRootDir, offer.zip.name))).toBe(false)
    expect(progress.at(-1)).toBe(99)
  })

  it('rejects SHA-256 mismatch, provenance mismatch, daemon downgrade, quarantine, and codesign failure', async () => {
    const cacheRoot = await mkdtemp(join(tmpdir(), 'orca-stage-fail-'))
    tempDirs.push(cacheRoot)

    // 1. SHA-256 mismatch in SHA256SUMS
    const badSums = buildFixture({ mutateSums: true })
    await expect(
      stageForkMacUpdate(badSums.offer, {
        cacheRoot,
        darwinRelease: '24.3.0',
        fetchImpl: badSums.fetchImpl,
        runTool: makeToolRunner()
      })
    ).rejects.toThrow('SHA256SUMS')

    // 2. Unverified release-verification.json
    const unverified = buildFixture({ verified: false })
    await expect(
      stageForkMacUpdate(unverified.offer, {
        cacheRoot,
        darwinRelease: '24.3.0',
        fetchImpl: unverified.fetchImpl,
        runTool: makeToolRunner()
      })
    ).rejects.toThrow('not marked verified')

    // 3. Daemon protocol downgrade throws ForkUpdateCodedError
    const downgrade = buildFixture({ daemonProtocolVersion: 1 })
    await expect(
      stageForkMacUpdate(downgrade.offer, {
        cacheRoot,
        darwinRelease: '24.3.0',
        runningProtocol: 99,
        fetchImpl: downgrade.fetchImpl,
        runTool: makeToolRunner()
      })
    ).rejects.toBeInstanceOf(ForkUpdateCodedError)

    // 4. Quarantine remaining fails and cleans up stage dir
    const quarantined = buildFixture()
    await expect(
      stageForkMacUpdate(quarantined.offer, {
        cacheRoot,
        darwinRelease: '24.3.0',
        fetchImpl: quarantined.fetchImpl,
        runTool: makeToolRunner({ quarantineRemaining: true })
      })
    ).rejects.toThrow('Quarantine')

    // 5. Pinned codesign failure fails and cleans up stage dir
    const badSign = buildFixture()
    await expect(
      stageForkMacUpdate(badSign.offer, {
        cacheRoot,
        darwinRelease: '24.3.0',
        fetchImpl: badSign.fetchImpl,
        runTool: makeToolRunner({ codesignFail: true })
      })
    ).rejects.toThrow('codesign')

    // 6. Escaping symlink fails
    const badLink = buildFixture()
    await expect(
      stageForkMacUpdate(badLink.offer, {
        cacheRoot,
        darwinRelease: '24.3.0',
        fetchImpl: badLink.fetchImpl,
        runTool: makeToolRunner({ escapeSymlink: true })
      })
    ).rejects.toThrow('escapes')

    // All failed stages were cleaned up
    expect(await readdir(cacheRoot)).toEqual([])
  })

  it('rejects redirects to untrusted hosts', async () => {
    const cacheRoot = await mkdtemp(join(tmpdir(), 'orca-stage-host-'))
    tempDirs.push(cacheRoot)
    const { offer, fetchImpl } = buildFixture()
    const evilFetch: ForkFetchLike = async (url, init) => {
      if (url === offer.zip.url) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://evil.example.com/Orca.zip' }
        })
      }
      return fetchImpl(url, init)
    }

    await expect(
      stageForkMacUpdate(offer, {
        cacheRoot,
        darwinRelease: '24.3.0',
        fetchImpl: evilFetch,
        runTool: makeToolRunner()
      })
    ).rejects.toThrow('untrusted URL host')
  })

  it('sweeps abandoned staging directories older than 24h while keeping live-PID or recent dirs', async () => {
    const cacheRoot = await mkdtemp(join(tmpdir(), 'orca-sweep-'))
    tempDirs.push(cacheRoot)
    const deadOld = join(cacheRoot, 'personal-10-1-99999999-deadbeef')
    const liveOld = join(cacheRoot, `personal-11-1-${process.pid}-cafebabe`)
    const deadFresh = join(cacheRoot, 'personal-12-1-99999998-12345678')
    await Promise.all([mkdir(deadOld), mkdir(liveOld), mkdir(deadFresh)])

    const oldDate = new Date(FIXED_NOW_MS - 48 * 60 * 60 * 1000)
    const freshDate = new Date(FIXED_NOW_MS - 60 * 60 * 1000)
    await utimes(deadOld, oldDate, oldDate)
    await utimes(liveOld, oldDate, oldDate)
    await utimes(deadFresh, freshDate, freshDate)

    await sweepStaleForkUpdateStagingDirs(cacheRoot, FIXED_NOW_MS)
    expect(existsSync(deadOld)).toBe(false)
    expect(existsSync(liveOld)).toBe(true)
    expect(existsSync(deadFresh)).toBe(true)
  })
})
