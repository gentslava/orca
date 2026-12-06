import type { Worktree } from '../../../shared/worktree/types'
import { isWindowsAbsolutePathLike } from '../../../shared/file-access/cross-platform-path'
import { extractUncShareHost } from '../../../shared/file-access/unc-host'
import { getLocalWorktreePathAccess } from '../../workspaces/removal/local-worktree-filesystem'
import { isWorktreePathMissing } from '../../workspaces/removal/worktree-removal-safety'
import {
  WORKSPACE_CLEANUP_GIT_READ_TIMEOUT_MS,
  withWorkspaceCleanupTimeout
} from './workspace-cleanup-scan-primitives'

export async function isMissingWorkspaceCleanupCheckout(
  worktree: Worktree,
  signal?: AbortSignal
): Promise<boolean> {
  if (
    worktree.prunable !== true ||
    worktree.locked ||
    worktree.isMainWorktree ||
    worktree.isBare ||
    (process.platform === 'win32' &&
      (!isWindowsAbsolutePathLike(worktree.path) || extractUncShareHost(worktree.path) !== null))
  ) {
    return false
  }
  return withWorkspaceCleanupTimeout(
    () =>
      isWorktreePathMissing(worktree.path, getLocalWorktreePathAccess({}, worktree.path).statPath),
    WORKSPACE_CLEANUP_GIT_READ_TIMEOUT_MS,
    'Timed out checking whether the checkout still exists.',
    signal
  )
}
