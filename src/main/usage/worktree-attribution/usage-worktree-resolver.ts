import { realpath } from 'node:fs/promises'
import { win32 } from 'node:path'
import {
  normalizeWindowsTranscriptPath,
  parseWslUncPath,
  toWindowsWslUncPath,
  uncRouteKey,
  wslUncDrivePathToWindows
} from '../../../shared/file-access/wsl-paths'
import {
  areWorktreePathsEqual,
  isWorktreePathDescendant
} from '../../git/worktrees/catalog/worktree-path-comparison'
import { canonicalizeUsageWorktreePaths } from './usage-worktree-canonicalizer'
import { normalizeFsPath } from './usage-path-comparison'
import type { UsageScanWorktreeRef } from '../provider-lifecycle/usage-provider-contract'

/** Maps an event's `cwd` to the worktree that contains it, or null when it is outside every one. */
export type UsageWorktreeResolver = (cwd: string) => UsageScanWorktreeRef | null

// Resolving a historical UNC path could boot a stopped distro or contact a network share.
export async function resolveUsagePath(value: string): Promise<string> {
  if (process.platform === 'win32' && uncRouteKey(value)) {
    return value
  }
  return realpath(value).catch(() => value)
}

export function usageWslPath(value: string) {
  if (process.platform !== 'win32') {
    return null
  }
  const wsl = parseWslUncPath(value) ?? parseWslUncPath(normalizeWindowsTranscriptPath(value))
  if (!wsl) {
    return null
  }
  // Give both share aliases the same length before sorting nested worktrees.
  const unc = win32.resolve(toWindowsWslUncPath(wsl.linuxPath, wsl.distro))
  return { unc, drive: wslUncDrivePathToWindows(unc, wsl.distro) }
}

// Git composes macOS paths while a folder on disk or a logged cwd can be decomposed.
function comparableFsPath(pathValue: string): string {
  const normalized = normalizeFsPath(pathValue)
  return process.platform === 'darwin' ? normalized.normalize('NFC') : normalized
}

async function canonicalizePath(pathValue: string): Promise<string> {
  const resolved = await resolveUsagePath(pathValue)
  const wsl = usageWslPath(resolved)
  return wsl?.drive ?? wsl?.unc ?? comparableFsPath(resolved)
}

/** Memoize per cwd within one scan to avoid events × worktrees attribution cost (STA-7724). */
export async function createUsageWorktreeResolver(
  worktrees: readonly UsageScanWorktreeRef[]
): Promise<UsageWorktreeResolver> {
  const canonicalized = await canonicalizeUsageWorktreePaths(worktrees, canonicalizePath)
  // Most sessions run at a worktree root; skip the linear containment scan for those.
  const worktreeByPath = new Map<string, UsageScanWorktreeRef>()
  for (const worktree of canonicalized) {
    if (!worktreeByPath.has(worktree.canonicalPath)) {
      worktreeByPath.set(worktree.canonicalPath, worktree)
    }
  }
  const match = (cwd: string) =>
    worktreeByPath.get(cwd) ??
    canonicalized.find(
      ({ canonicalPath }) =>
        areWorktreePathsEqual(canonicalPath, cwd) || isWorktreePathDescendant(cwd, canonicalPath)
    )
  const worktreeByCwd = new Map<string, UsageScanWorktreeRef | null>()
  return (cwd) => {
    const memoized = worktreeByCwd.get(cwd)
    // Outside-worktree null results are cached too; only undefined misses.
    if (memoized !== undefined) {
      return memoized
    }
    const wsl = usageWslPath(cwd)
    // A distro root may also own a mounted directory without a matching Windows worktree.
    const resolved =
      (wsl?.drive ? match(wsl.drive) : null) ?? match(wsl?.unc ?? comparableFsPath(cwd)) ?? null
    worktreeByCwd.set(cwd, resolved)
    return resolved
  }
}
