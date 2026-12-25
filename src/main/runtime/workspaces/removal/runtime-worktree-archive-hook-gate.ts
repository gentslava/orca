import type { GitWorktreeInfo } from '../../../../shared/worktree/types'
import { nativeWindowsMarkerMissing } from '../../../git/worktrees/removal/windows-worktree-removal'
import { isCheckoutMarkerAbsentForArchiveHook } from '../../../workspaces/removal/worktree-removal-gitdir-identity'
import type {
  ArchiveHookOverride,
  ArchiveHookSkipped
} from '../../../../shared/worktree/removal/archive-hook-removal-gate'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { LocalProjectWorktreeGitOptions } from '../../../workspaces/execution-host/project-runtime-git-options'
import { readWorktreeRemovalConfig } from '../../../git/worktrees/content-paths/worktree-shared-directories'
import { runRegisteredArchiveHook } from '../../../ipc/worktrees/removal/registered-local-worktree-preflight'
import type { RuntimeStore } from '../../construction/runtime-store-contract'
import type { RuntimeWorktreeRemovalTarget } from '../catalog/runtime-worktree-selection'
import { assertRuntimeWorktreeRemovalInstanceUnchanged } from './runtime-worktree-removal-target'

// Archive refusal precedes refresh, preflights, PTY stop and Git deletion; failure must leave them untouched (#19334).
export async function evaluateRegisteredWorktreeArchiveHook(args: {
  repo: Repo
  target: RuntimeWorktreeRemovalTarget
  registeredWorktree: GitWorktreeInfo
  store: RuntimeStore
  localOptions: LocalProjectWorktreeGitOptions
  hasLocalOptions: boolean
  runHooks: boolean
  allowFailedArchiveHook: boolean
}) {
  const { repo, registeredWorktree, localOptions } = args
  const canonicalPath = registeredWorktree.path
  const {
    hooks,
    linkedPaths: initialLinks,
    archiveOnlyInCheckout
  } = await readWorktreeRemovalConfig(repo, canonicalPath)
  let warning: string | undefined
  let archiveHookOverride: ArchiveHookOverride | undefined
  let archiveHookRan = false
  let archiveHookSkipped: ArchiveHookSkipped | undefined
  if (hooks?.scripts.archive) {
    if (!args.runHooks) {
      warning = `orca.yaml archive hook skipped for ${canonicalPath}; pass --run-hooks to run it.`
      console.warn(`[hooks] ${warning}`)
      archiveHookSkipped = { reason: 'skipped' }
    } else if (
      (await nativeWindowsMarkerMissing(canonicalPath, localOptions)) ||
      (await isCheckoutMarkerAbsentForArchiveHook(canonicalPath, localOptions))
    ) {
      archiveHookSkipped = { reason: 'checkout-missing' }
    } else {
      assertRuntimeWorktreeRemovalInstanceUnchanged(args.store, args.target)
      archiveHookOverride = await runRegisteredArchiveHook({
        registeredWorktree,
        repo,
        localOptions: args.hasLocalOptions ? localOptions : undefined,
        worktreeId: args.target.id,
        hooks,
        projectStore: args.store,
        checkoutGuard: args.target.checkoutGuard,
        verifyInstance: () =>
          assertRuntimeWorktreeRemovalInstanceUnchanged(args.store, args.target),
        allowFailure: args.allowFailedArchiveHook
      })
      archiveHookRan = !archiveHookOverride
    }
  } else if (archiveOnlyInCheckout) {
    archiveHookSkipped = { reason: 'checkout-only' }
  }
  return {
    hooks,
    initialLinks,
    warning,
    archiveHookOverride,
    archiveHookRan,
    archiveHookSkipped
  }
}
