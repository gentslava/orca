import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FORK_MAC_PREVIEW_CERT_SHA1 } from '../releases/updater-fork-release-feed'
import {
  isCompatibleRunningSignature,
  preflightForkMacDestination,
  type MacToolRunner
} from './mac-fork-update-preflight'

vi.mock('electron', () => ({
  app: { getVersion: () => '', isPackaged: false },
  net: { fetch: vi.fn() }
}))

const tempDirs: string[] = []

async function createTempApp(): Promise<{ root: string; appPath: string; execPath: string }> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'orca-preflight-test-')))
  tempDirs.push(root)
  const appPath = join(root, 'Orca.app')
  const macOsDir = join(appPath, 'Contents', 'MacOS')
  await mkdir(macOsDir, { recursive: true })
  await writeFile(join(appPath, 'Contents', 'Info.plist'), '<plist/>')
  const execPath = join(macOsDir, 'Orca')
  await writeFile(execPath, 'binary')
  return { root, appPath, execPath }
}

function makeRunner({
  bundleId = 'com.stablyai.orca',
  dr = `designated => identifier "com.stablyai.orca" and certificate leaf = H"${FORK_MAC_PREVIEW_CERT_SHA1}"`
} = {}): MacToolRunner {
  return async (program) => {
    if (program.endsWith('PlistBuddy')) {
      return { stdout: `${bundleId}\n`, stderr: '' }
    }
    if (program.endsWith('codesign')) {
      return { stdout: `${dr}\n`, stderr: '' }
    }
    throw new Error(`Unexpected tool ${program}`)
  }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (!dir) {
      continue
    }
    await chmod(dir, 0o755).catch(() => {})
    await chmod(join(dir, 'Orca.app'), 0o755).catch(() => {})
    await chmod(join(dir, 'Orca.app', 'Contents'), 0o755).catch(() => {})
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
})

describe('macOS fork update destination preflight', () => {
  it('accepts a writable bundle signed with the pinned preview cert or ad-hoc cdhash', async () => {
    const { appPath, execPath } = await createTempApp()
    const pinned = await preflightForkMacDestination({ execPath, runTool: makeRunner() })
    expect(pinned).toEqual({ ok: true, destination: appPath })

    const adhoc = await preflightForkMacDestination({
      execPath,
      runTool: makeRunner({ dr: '# designated => cdhash H"0123456789abcdef"' })
    })
    expect(adhoc).toEqual({ ok: true, destination: appPath })
  })

  it('rejects foreign local certificates and Apple Developer ID signatures', async () => {
    const { execPath } = await createTempApp()
    const foreignCert = await preflightForkMacDestination({
      execPath,
      runTool: makeRunner({
        dr: 'designated => identifier "com.stablyai.orca" and certificate leaf = H"0000000000000000000000000000000000000000"'
      })
    })
    expect(foreignCert).toMatchObject({ ok: false, reason: 'foreign-signature' })

    expect(
      isCompatibleRunningSignature(
        'designated => identifier "com.stablyai.orca" and anchor apple generic and certificate leaf[subject.OU] = "ABCD123456"'
      )
    ).toBe(false)
  })

  it('rejects symlink bundles, App Translocation, mounted /Volumes, and wrong bundle IDs', async () => {
    const { root, appPath, execPath } = await createTempApp()
    const linkApp = join(root, 'Linked.app')
    await symlink(appPath, linkApp)
    expect(
      await preflightForkMacDestination({
        execPath: join(linkApp, 'Contents', 'MacOS', 'Orca'),
        runTool: makeRunner()
      })
    ).toMatchObject({ ok: false, reason: 'invalid-bundle' })

    const translocatedApp = join(root, 'AppTranslocation', 'ABC', 'd', 'Orca.app')
    await mkdir(join(translocatedApp, 'Contents', 'MacOS'), { recursive: true })
    expect(
      await preflightForkMacDestination({
        execPath: join(translocatedApp, 'Contents', 'MacOS', 'Orca'),
        runTool: makeRunner()
      })
    ).toMatchObject({ ok: false, reason: 'translocated' })

    expect(
      await preflightForkMacDestination({
        execPath,
        runTool: makeRunner({ bundleId: 'com.example.other' })
      })
    ).toMatchObject({ ok: false, reason: 'wrong-bundle-id' })
  })

  it('rejects non-writable destination bundle or parent folder', async () => {
    const { appPath, execPath } = await createTempApp()
    await chmod(join(appPath, 'Contents'), 0o555)
    try {
      const result = await preflightForkMacDestination({ execPath, runTool: makeRunner() })
      expect(result).toMatchObject({ ok: false, reason: 'not-writable', destination: appPath })
    } finally {
      await chmod(join(appPath, 'Contents'), 0o755)
    }
  })
})
