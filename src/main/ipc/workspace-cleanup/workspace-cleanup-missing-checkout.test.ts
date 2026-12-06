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
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { RuntimeWorktreePsSummary } from '../../../shared/worktree/catalog/runtime-worktree-contracts'
import { partialRuntimeStore } from '../../runtime/construction/test-context/runtime-store-partial-fixture'
import { WorkspaceCleanupGitEvidenceReuse } from './workspace-cleanup-git-evidence-reuse'
import { collectWorkspaceCleanupWorkspaces } from '../../workspaces/cleanup/workspace-cleanup-run-evidence'

installRealWorkerThreadChildProcesses()
const execFileAsync = promisify(execFile)

for (const objectFormat of ['sha1', 'sha256'] as const) {
  it(`retires a missing ${objectFormat} checkout registration while preserving branch and detached history`, async (context) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'orca-cleanup-missing-')))
    const repoPath = join(root, 'repo')
    const checkoutPath = join(root, 'checkout')
    const git = async (args: string[]) =>
      (await execFileAsync('git', args, { cwd: repoPath })).stdout.trim()
    try {
      await mkdir(repoPath)
      try {
        await git(['init', '-q', ...(objectFormat === 'sha256' ? ['--object-format=sha256'] : [])])
      } catch (error) {
        if (
          objectFormat === 'sha256' &&
          error instanceof Error &&
          /unknown (option|hash algorithm)/i.test(error.message)
        ) {
          return context.skip()
        }
        throw error
      }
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
          skipGit: true,
          forceGitCheck: false,
          findAutomationRun: () => undefined,
          repoRefs: createWorkspaceCleanupRepoRefs(repo)
        })
      // Absence is classified even when recent activity skips the status/ref reads.
      worktree.lastActivityAt = Date.now() - 24 * 60 * 60 * 1000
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
      const summary: RuntimeWorktreePsSummary = {
        workspaceKind: 'git',
        worktreeId: worktree.id,
        repoId: repo.id,
        path: checkoutPath,
        branch: worktree.branch,
        displayName: 'Fixture',
        isMainWorktree: false,
        isPinned: false,
        isActive: false,
        isArchived: false,
        parentWorktreeId: null,
        agents: [],
        lastActivityAt: worktree.lastActivityAt,
        unverifiableTerminalCount: 0,
        repo: 'Fixture',
        hasHostSidebarActivity: false,
        childWorktreeIds: [],
        workspaceStatus: '',
        sortOrder: 0,
        linkedIssue: null,
        linkedPR: null,
        linkedLinearIssue: null,
        linkedGitLabMR: null,
        linkedGitLabIssue: null,
        comment: '',
        unread: false,
        liveTerminalCount: 0,
        hasAttachedPty: false,
        lastOutputAt: null,
        preview: '',
        status: 'inactive'
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: all other collection dependencies use the read-only store and empty host state.
      const runtime = {
        getWorktreePs: async () => ({ worktrees: [summary], truncated: false }),
        getExistingOrchestrationDb: () => null
      } as unknown as OrcaRuntimeService
      const collected = await collectWorkspaceCleanupWorkspaces({
        store: partialRuntimeStore({
          getRepos: () => [repo],
          getRepo: () => repo,
          getWorktreeMeta: () => worktree,
          getWorktreeMetaForHost: () => worktree
        }),
        runtime,
        globalRules: policy.rules,
        now: Date.now(),
        readPairedFolderChildren: async () => ({ complete: true, children: [] }),
        readAutomationIndex: () => ({
          automationsById: new Map(),
          getRun: () => undefined,
          recurringTargetWorktreeIds: new Set()
        }),
        gitEvidenceReuse: new WorkspaceCleanupGitEvidenceReuse().beginPass({
          reuse: true,
          now: Date.now(),
          readBudget: 0
        })
      })
      expect(collected).toHaveLength(1)
      expect(evaluateWorkspaceCleanup(collected[0].input, collected[0].policy, Date.now())).toEqual(
        {
          action: 'delete',
          reason: 'missing-checkout'
        }
      )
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
      expect(await readFile(join(checkoutPath, 'new-work.txt'), 'utf8')).toBe(
        'keep this replacement'
      )
      const replacement = await candidate()
      expect(replacement.git.missingCheckout).toBeUndefined()
      expect(replacement.git.checkedAt).toBeNull()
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
      expect(detachedHead.length).toBe(objectFormat === 'sha256' ? 64 : 40)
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
}
