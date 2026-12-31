import { getLocalUsageDay } from '../reporting/range-query/usage-calendar-range'
import { defaultUsageProjectLabel, normalizeComparablePath } from './usage-path-comparison'
import { canonicalWorktreePath } from '../../git/worktrees/catalog/worktree-path-comparison'
import { usageWslPath, type UsageWorktreeResolver } from './usage-worktree-resolver'

export type UnattributedUsageEvent = {
  timestamp: string
  cwd: string | null
}

export type UsageEventAttribution = {
  day: string
  projectKey: string
  projectLabel: string
  repoId: string | null
  worktreeId: string | null
}

function cwdProjectKey(cwd: string) {
  const wsl = usageWslPath(cwd)
  return wsl && !wsl.drive
    ? canonicalWorktreePath(wsl.unc)
    : normalizeComparablePath(wsl?.drive ?? cwd)
}

export function attributeUsageEvent<T extends UnattributedUsageEvent>(
  event: T,
  resolveWorktree: UsageWorktreeResolver
): (T & UsageEventAttribution) | null {
  const day = getLocalUsageDay(event.timestamp)
  if (!day) {
    return null
  }
  const worktree = event.cwd ? resolveWorktree(event.cwd) : null
  return {
    ...event,
    day,
    projectKey: worktree
      ? `worktree:${worktree.worktreeId}`
      : event.cwd
        ? `cwd:${cwdProjectKey(event.cwd)}`
        : 'unscoped',
    projectLabel: worktree?.displayName ?? defaultUsageProjectLabel(event.cwd),
    repoId: worktree?.repoId ?? null,
    worktreeId: worktree?.worktreeId ?? null
  }
}
