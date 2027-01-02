import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FORK_MAC_PREVIEW_CERT_SHA1 } from '../releases/updater-fork-release-feed'
import { FORK_SWAP_SCRIPT, launchForkMacSwapInstaller } from './mac-fork-swap-installer'
import type { MacToolRunner } from './mac-fork-update-preflight'
import type { StagedForkMacUpdate } from './mac-fork-update-staging'

vi.mock('electron', () => ({
  app: { getVersion: () => '', isPackaged: false },
  net: { fetch: vi.fn() }
}))

const execFileAsync = promisify(execFile)
const tempDirs: string[] = []

function sha256(bytes: string): string {
  return createHash('sha256').update(bytes).digest('hex')
}

async function createStagedFixture(root: string): Promise<{
  dest: string
  staged: StagedForkMacUpdate
}> {
  const dest = join(root, 'Orca.app')
  await mkdir(join(dest, 'Contents', 'MacOS'), { recursive: true })
  await writeFile(join(dest, 'Contents', 'marker.txt'), 'old-version')

  const stageRoot = join(root, 'cache-stage')
  const stagedAppPath = join(stageRoot, 'extracted', 'Orca.app')
  await mkdir(join(stagedAppPath, 'Contents', 'Resources'), { recursive: true })
  await mkdir(join(stagedAppPath, 'Contents', 'MacOS'), { recursive: true })
  await writeFile(join(stagedAppPath, 'Contents', 'Resources', 'app.asar'), 'new-asar')
  await writeFile(join(stagedAppPath, 'Contents', 'MacOS', 'Orca'), 'new-exec')
  await writeFile(join(stagedAppPath, 'Contents', 'marker.txt'), 'new-version')

  return {
    dest,
    staged: {
      tag: 'personal-100-1',
      version: '1.4.323-local.forkpreview.101.aaaaaaaaaaaa',
      commit: 'a'.repeat(40),
      releaseUrl: 'https://github.com/gentslava/orca/releases/tag/personal-100-1',
      stageRootDir: stageRoot,
      stagedAppPath,
      expectedAppAsarSha256: sha256('new-asar'),
      expectedExecutableSha256: sha256('new-exec')
    }
  }
}

const okRunner: MacToolRunner = async (program, args) => {
  if (program === '/usr/bin/codesign' && args[0] === '-d' && args[1] === '-r-') {
    return {
      stdout: `designated => identifier "com.stablyai.orca" and certificate leaf = H"${FORK_MAC_PREVIEW_CERT_SHA1}"\n`,
      stderr: ''
    }
  }
  return { stdout: '', stderr: '' }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }
})

describe('macOS fork atomic swap installer', () => {
  it('atomically swaps candidate into destination after parent PID exits and cleans up', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'orca-swap-ok-')))
    tempDirs.push(root)
    const dest = join(root, 'Orca.app')
    const swapDir = join(root, '.orca-fork-update-test')
    const candidate = join(swapDir, 'Orca.app')
    const backup = join(swapDir, 'Previous Orca.app')
    const cacheDir = join(root, 'cache-stage')
    const logFile = join(root, 'fork-updater.log')

    await mkdir(join(dest, 'Contents'), { recursive: true })
    await writeFile(join(dest, 'Contents', 'version.txt'), 'v1')
    await mkdir(join(candidate, 'Contents'), { recursive: true })
    await writeFile(join(candidate, 'Contents', 'version.txt'), 'v2')
    await mkdir(cacheDir, { recursive: true })

    // Spawn a short-lived dummy parent process so the swap script waits for it to exit
    const dummyParent = spawn('/bin/sh', ['-c', 'sleep 0.2'], { stdio: 'ignore' })
    const parentPid = dummyParent.pid
    expect(parentPid).toBeDefined()

    await execFileAsync('/bin/sh', [
      '-c',
      FORK_SWAP_SCRIPT,
      'orca-fork-swap',
      String(parentPid),
      dest,
      candidate,
      backup,
      swapDir,
      cacheDir,
      logFile,
      '0',
      '0',
      ''
    ])

    expect(await readFile(join(dest, 'Contents', 'version.txt'), 'utf8')).toBe('v2')
    expect(existsSync(swapDir)).toBe(false)
    expect(existsSync(cacheDir)).toBe(false)
    expect(await readFile(logFile, 'utf8')).toContain(`swapped ${dest} successfully`)
  })

  it('rolls back destination from backup if moving candidate into place fails', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'orca-swap-rollback-')))
    tempDirs.push(root)
    const dest = join(root, 'Orca.app')
    const swapDir = join(root, '.orca-fork-update-rollback')
    const missingCandidate = join(swapDir, 'Missing.app')
    const backup = join(swapDir, 'Previous Orca.app')
    const cacheDir = join(root, 'cache-stage')
    const logFile = join(root, 'fork-updater.log')

    await mkdir(join(dest, 'Contents'), { recursive: true })
    await mkdir(swapDir, { recursive: true })
    await writeFile(join(dest, 'Contents', 'version.txt'), 'v1-intact')

    await expect(
      execFileAsync('/bin/sh', [
        '-c',
        FORK_SWAP_SCRIPT,
        'orca-fork-swap',
        '99999999',
        dest,
        missingCandidate,
        backup,
        swapDir,
        cacheDir,
        logFile,
        '0',
        '0',
        ''
      ])
    ).rejects.toThrow()

    expect(await readFile(join(dest, 'Contents', 'version.txt'), 'utf8')).toBe('v1-intact')
    expect(await readFile(logFile, 'utf8')).toContain('rolling back')
  })

  it('re-verifies anti-TOCTOU hashes before spawning and restores staged app on tamper', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'orca-swap-toctou-')))
    tempDirs.push(root)
    const { dest, staged } = await createStagedFixture(root)

    // Tamper with staged app.asar after staging
    await writeFile(join(staged.stagedAppPath, 'Contents', 'Resources', 'app.asar'), 'tampered')
    const spawnHelper = vi.fn()

    await expect(
      launchForkMacSwapInstaller(staged, {
        relaunch: true,
        logFile: join(root, 'fork-updater.log'),
        preflight: async () => ({ ok: true, destination: dest }),
        runTool: okRunner,
        spawnHelper
      })
    ).rejects.toThrow('app.asar SHA-256 changed')

    expect(spawnHelper).not.toHaveBeenCalled()
    expect(existsSync(staged.stagedAppPath)).toBe(true)
  })

  it('sanitizes Node/Electron env vars and never matches external Orca Agents.app daemon', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'orca-swap-env-')))
    tempDirs.push(root)
    const { dest, staged } = await createStagedFixture(root)
    const unref = vi.fn()
    const spawnHelper = vi.fn().mockReturnValue({ unref })

    const prevRunAsNode = process.env.ELECTRON_RUN_AS_NODE
    process.env.ELECTRON_RUN_AS_NODE = '1'
    try {
      await launchForkMacSwapInstaller(staged, {
        relaunch: true,
        background: true,
        userDataDir: '/tmp/custom-profile',
        logFile: join(root, 'fork-updater.log'),
        preflight: async () => ({ ok: true, destination: dest }),
        runTool: okRunner,
        spawnHelper
      })
    } finally {
      if (prevRunAsNode === undefined) {
        delete process.env.ELECTRON_RUN_AS_NODE
      } else {
        process.env.ELECTRON_RUN_AS_NODE = prevRunAsNode
      }
    }

    expect(spawnHelper).toHaveBeenCalledOnce()
    expect(unref).toHaveBeenCalledOnce()
    const [, , spawnOpts] = spawnHelper.mock.calls[0]
    expect(spawnOpts.detached).toBe(true)
    expect(spawnOpts.stdio).toBe('ignore')
    expect(spawnOpts.env?.ELECTRON_RUN_AS_NODE).toBeUndefined()
    // Script only matches same-bundle GUI/helpers, never external Orca Agents.app daemon host
    expect(FORK_SWAP_SCRIPT).not.toContain('Orca Agents')
  })
})
