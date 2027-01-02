import { runProcess } from '@orca/process-host'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { access, mkdtemp } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { lstat, open, realpath, rm } from '../../filesystem/asar-transparent-fs'
import { FORK_MAC_PREVIEW_CERT_SHA1 } from '../releases/updater-fork-release-feed'

export const ORCA_MAC_BUNDLE_ID = 'com.stablyai.orca'

export type MacToolRunner = (
  program: string,
  args: readonly string[]
) => Promise<{ stdout: string; stderr: string }>

export function sha256Buffer(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256')
  const handle = await open(filePath, 'r')
  try {
    const buffer = Buffer.allocUnsafe(256 * 1024)
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null)
      if (bytesRead === 0) {
        break
      }
      hash.update(buffer.subarray(0, bytesRead))
    }
  } finally {
    await handle.close()
  }
  return hash.digest('hex')
}

export async function runMacTool(
  program: string,
  args: readonly string[]
): Promise<{ stdout: string; stderr: string }> {
  const result = await runProcess({
    program,
    args,
    maxOutputBytes: 16 * 1024 * 1024,
    timeoutMs: null
  })
  if (result.code !== 0 || result.signal || result.timedOut) {
    const detail = result.stderr.trim() || result.stdout.trim()
    const status = result.signal
      ? `signal ${result.signal}`
      : result.timedOut
        ? 'timed out'
        : `exit code ${result.code}`
    throw new Error(`${program} failed (${status})${detail ? `: ${detail}` : ''}`)
  }
  return { stdout: result.stdout, stderr: result.stderr }
}

export type MacForkPreflightFailureReason =
  | 'invalid-bundle'
  | 'translocated'
  | 'read-only-volume'
  | 'wrong-bundle-id'
  | 'foreign-signature'
  | 'not-writable'

export type MacForkPreflightResult =
  | { ok: true; destination: string }
  | { ok: false; reason: MacForkPreflightFailureReason; destination?: string; detail: string }

export type MacForkPreflightOptions = {
  execPath?: string
  runTool?: MacToolRunner
}

export function expectedPinnedLeafRequirement(id: string): string {
  return `identifier "${id}" and certificate leaf = H"${FORK_MAC_PREVIEW_CERT_SHA1}"`
}

export function isCompatibleRunningSignature(designatedRequirementOutput: string): boolean {
  const trimmed = designatedRequirementOutput.trim()
  if (/^#?\s*designated => cdhash\b/i.test(trimmed)) {
    return true
  }
  const expected =
    `designated => ${expectedPinnedLeafRequirement(ORCA_MAC_BUNDLE_ID)}`.toLowerCase()
  return trimmed.toLowerCase() === expected
}

function resolveBundleFromExecPath(execPath: string): string | null {
  if (basename(execPath) !== 'Orca') {
    return null
  }
  const macOsDir = dirname(execPath)
  if (basename(macOsDir) !== 'MacOS') {
    return null
  }
  const contentsDir = dirname(macOsDir)
  if (basename(contentsDir) !== 'Contents') {
    return null
  }
  const bundleDir = dirname(contentsDir)
  return bundleDir.endsWith('.app') ? bundleDir : null
}

function getErrorCode(error: unknown): string | undefined {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : undefined
}

export async function preflightForkMacDestination(
  options: MacForkPreflightOptions = {}
): Promise<MacForkPreflightResult> {
  const execPath = options.execPath ?? process.execPath
  const runTool = options.runTool ?? runMacTool

  const bundlePath = resolveBundleFromExecPath(execPath)
  if (!bundlePath) {
    return {
      ok: false,
      reason: 'invalid-bundle',
      detail: 'Running executable is not inside a standard Orca.app bundle.'
    }
  }

  let realBundle: string
  try {
    const stat = await lstat(bundlePath)
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      return {
        ok: false,
        reason: 'invalid-bundle',
        destination: bundlePath,
        detail: 'Orca.app is a symlink or not a real application bundle.'
      }
    }
    realBundle = await realpath(bundlePath)
  } catch {
    return {
      ok: false,
      reason: 'invalid-bundle',
      destination: bundlePath,
      detail: 'Could not inspect the running Orca.app bundle.'
    }
  }

  if (realBundle.includes('/AppTranslocation/')) {
    return {
      ok: false,
      reason: 'translocated',
      destination: realBundle,
      detail: 'Orca is running under macOS App Translocation. Move Orca.app to /Applications first.'
    }
  }

  if (realBundle.startsWith('/Volumes/')) {
    return {
      ok: false,
      reason: 'read-only-volume',
      destination: realBundle,
      detail: 'Orca is running from a mounted volume. Copy Orca.app to /Applications first.'
    }
  }

  try {
    const { stdout } = await runTool('/usr/libexec/PlistBuddy', [
      '-c',
      'Print :CFBundleIdentifier',
      join(realBundle, 'Contents', 'Info.plist')
    ])
    if (stdout.trim() !== ORCA_MAC_BUNDLE_ID) {
      return {
        ok: false,
        reason: 'wrong-bundle-id',
        destination: realBundle,
        detail: `Unexpected bundle identifier: ${stdout.trim()}`
      }
    }
  } catch {
    return {
      ok: false,
      reason: 'wrong-bundle-id',
      destination: realBundle,
      detail: 'Could not read CFBundleIdentifier from Orca.app.'
    }
  }

  try {
    const { stdout } = await runTool('/usr/bin/codesign', ['-d', '-r-', realBundle])
    if (!isCompatibleRunningSignature(stdout)) {
      return {
        ok: false,
        reason: 'foreign-signature',
        destination: realBundle,
        detail: 'Running Orca.app uses a different signing identity; refusing in-place swap.'
      }
    }
  } catch {
    return {
      ok: false,
      reason: 'foreign-signature',
      destination: realBundle,
      detail: 'Could not verify the running Orca.app signing identity.'
    }
  }

  const parentDir = dirname(realBundle)
  let probeDir: string | null = null
  try {
    probeDir = await mkdtemp(join(parentDir, `.orca-write-probe-${process.pid}-`))
    await rm(probeDir, { recursive: true, force: true })
    probeDir = null
  } catch (error) {
    const code = getErrorCode(error)
    return {
      ok: false,
      reason: code === 'EROFS' ? 'read-only-volume' : 'not-writable',
      destination: realBundle,
      detail:
        code === 'EROFS'
          ? 'Orca.app is on a read-only filesystem.'
          : 'Application folder is not writable by the current user.'
    }
  } finally {
    if (probeDir) {
      await rm(probeDir, { recursive: true, force: true }).catch(() => {})
    }
  }

  try {
    await access(realBundle, constants.W_OK)
    await access(join(realBundle, 'Contents'), constants.W_OK)
  } catch (error) {
    const code = getErrorCode(error)
    return {
      ok: false,
      reason: code === 'EROFS' ? 'read-only-volume' : 'not-writable',
      destination: realBundle,
      detail: 'Current user cannot modify or replace the installed Orca.app bundle.'
    }
  }

  return { ok: true, destination: realBundle }
}
