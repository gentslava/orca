import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { installRealWorkerThreadChildProcesses } from '../../worker-thread-child-process/worker-thread-child-process-real.test-fixtures'
import { listWorktreesStrict } from '../../git/worktrees/catalog/worktree-listing'
import { removeStaleLocalWorktreeRegistration } from '../../workspaces/removal/local-worktree-removal-recovery'
import { mergeWorktree } from '../worktrees/metadata/worktree-metadata-merge'
import { buildWorkspaceCleanupCandidate } from './workspace-cleanup-candidate'
import { createWorkspaceCleanupRepoRefs } from './workspace-cleanup-merge-evidence'
import { evaluateWorkspaceCleanup } from '../../../shared/workspace-cleanup/workspace-cleanup-evaluation'
import { getDefaultWorkspaceCleanupRules } from '../../../shared/workspace-cleanup/workspace-cleanup-policy'
import type { Repo } from '../../../shared/repository/repo-types'

installRealWorkerThreadChildProcesses()
const execFileAsync = promisify(execFile)

it('retires a missing checkout registration while preserving its branch and refusing a replacement directory', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'orca-cleanup-missing-')))
  const repoPath = join(root, 'repo')
  const checkoutPath = join(root, 'checkout')
  const git = async (args: string[]) =>
    (await execFileAsync('git', args, { cwd: repoPath })).stdout.trim()
  try {
    await mkdir(repoPath)
    await git(['init', '-q'])
    await git([
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '--allow-empty',
      '-qm',
      'seed'
    ])
    await git(['worktree', 'add', '-qb', 'keep-me', checkoutPath])
    const head = await git(['rev-parse', 'refs/heads/keep-me'])
    await rm(checkoutPath, { recursive: true })
    const row = (await listWorktreesStrict(repoPath)).find(
      (item) => item.branch === 'refs/heads/keep-me'
    )
    if (!row) {
      throw new Error('Fixture worktree was not registered')
    }
    const repo: Repo = {
      id: 'r',
      path: repoPath,
      displayName: 'Fixture',
      badgeColor: '',
      addedAt: 0
    }
    const worktree = mergeWorktree(repo.id, row, undefined)
    const candidate = () =>
      buildWorkspaceCleanupCandidate({
        repo,
        worktree,
        scannedAt: Date.now(),
        route: { kind: 'local', hostId: 'local' },
        prCache: {},
        skipGit: false,
        forceGitCheck: true,
        findAutomationRun: () => undefined,
        repoRefs: createWorkspaceCleanupRepoRefs(repo)
      })
    const missing = await candidate()
    expect(missing.git.missingCheckout).toBe(true)
    expect(missing.blockers).toEqual([])
    const policy = {
      source: 'global' as const,
      inactiveActionSupported: false,
      rules: {
        ...getDefaultWorkspaceCleanupRules(),
        inactive: { enabled: true, afterDays: 14, action: 'delete' as const }
      }
    }
    expect(evaluateWorkspaceCleanup(missing, policy, Date.now())).toEqual({
      action: 'delete',
      reason: 'missing-checkout'
    })
    expect(
      evaluateWorkspaceCleanup({ ...missing, blockers: ['live-agent'] }, policy, Date.now())
    ).toEqual({
      action: 'keep',
      cause: 'agent-running',
      reason: 'missing-checkout'
    })
    await mkdir(checkoutPath)
    await writeFile(join(checkoutPath, 'new-work.txt'), 'keep this replacement')
    const removal = () =>
      removeStaleLocalWorktreeRegistration({
        canonicalWorktreePath: checkoutPath,
        repoPath,
        localWorktreeGitOptions: {},
        registeredWorktree: row,
        deleteBranch: false
      })
    await expect(removal()).rejects.toThrow('still exists on disk')
    expect(await readFile(join(checkoutPath, 'new-work.txt'), 'utf8')).toBe('keep this replacement')
    const replacement = await candidate()
    expect(replacement.git.missingCheckout).toBeUndefined()
    expect(replacement.blockers).toContain('git-status-error')
    await rm(checkoutPath, { recursive: true })
    await removal()
    expect(
      (await listWorktreesStrict(repoPath)).some((item) => item.branch === 'refs/heads/keep-me')
    ).toBe(false)
    expect(await git(['rev-parse', 'refs/heads/keep-me'])).toBe(head)
    await git(['worktree', 'add', '-q', '--detach', checkoutPath])
    const detachedGit = async (args: string[]) =>
      (await execFileAsync('git', args, { cwd: checkoutPath })).stdout.trim()
    await detachedGit([
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '--allow-empty',
      '-qm',
      'only detached history'
    ])
    const detachedHead = await detachedGit(['rev-parse', 'HEAD'])
    const detachedRow = (await listWorktreesStrict(repoPath)).find(
      (item) => item.head === detachedHead
    )
    if (!detachedRow) {
      throw new Error('Fixture detached worktree was not registered')
    }
    await rm(checkoutPath, { recursive: true })
    await removeStaleLocalWorktreeRegistration({
      canonicalWorktreePath: checkoutPath,
      repoPath,
      localWorktreeGitOptions: {},
      registeredWorktree: detachedRow,
      deleteBranch: false
    })
    await git(['reflog', 'expire', '--expire=now', '--all'])
    await git(['gc', '--prune=now'])
    expect(await git(['rev-parse', `refs/orca/cleanup/detached/${detachedHead}`])).toBe(
      detachedHead
    )
    expect(await git(['cat-file', '-t', detachedHead])).toBe('commit')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
