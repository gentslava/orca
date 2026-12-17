import { projectHostSetupProjectionFromRepos } from '../../../../shared/project/host-setup/project-host-setup-projection'
import { planSidebarRows } from '../../../../shared/sidebar-list/sidebar-row-plan'
import { cloneDefaultWorkspaceStatuses } from '../../../../shared/workspace/status/workspace-statuses'
import { expect, it } from 'vitest'
import { repo, worktree } from './worktree-list/grouping/worktree-list-groups-test-fixtures'
it('keeps host-local same-ID folder projects and their pins on their actual owners', () => {
  const local = {
    ...repo,
    id: 'same',
    path: '/same',
    displayName: 'Local folder',
    kind: 'folder' as const,
    executionHostId: 'local' as const
  }
  const remote = {
    ...local,
    path: '/remote',
    displayName: 'Remote folder',
    executionHostId: 'runtime:server' as const
  }
  const projection = projectHostSetupProjectionFromRepos([local, remote])
  const rows = [
    { ...worktree, id: 'same::/w', repoId: 'same', hostId: 'local' as const },
    { ...worktree, id: 'same::/w', repoId: 'same', hostId: 'runtime:server' as const }
  ]
  const plan = planSidebarRows({
    groupBy: 'repo',
    sortBy: 'manual',
    worktrees: rows,
    repos: [local, remote],
    repoMap: new Map([['same', local]]),
    repoOfWorktree: (row) => (row.hostId === 'local' ? local : remote),
    prGroupOf: () => 'in-progress',
    repoOrder: new Map([['same', 0]]),
    workspaceStatuses: cloneDefaultWorkspaceStatuses(),
    projectOrderBy: 'manual',
    lineageById: {},
    worktreeMap: new Map(),
    nestLineage: false,
    projectGroups: [],
    placeholderRepoIds: new Set(),
    importedWorktreesByRepo: new Map(),
    newExternalWorktreesInboxByRepo: new Map(),
    pendingCreations: [],
    projectGrouping: {
      projects: projection.projects,
      projectHostSetups: projection.setups,
      personalProjectOrder: {
        projects: { '["runtime:server","runtime:server","repo:same"]': { pinned: true } },
        settledOperations: []
      }
    },
    folderWorkspaces: [],
    defaultHostId: 'local',
    pinnedDisplayPolicy: 'single-location',
    filterRepoIds: []
  })
  for (const occurrence of plan.occurrencePlan.preferredByIdentity.values()) {
    expect(occurrence.owningSectionKey).toBe(occurrence.sectionKey)
  }
  const headers = plan.render(new Set()).filter((row) => row.type === 'header' && row.repo)
  expect(headers).toHaveLength(2)
  expect(
    headers.flatMap((row) => (row.type === 'header' ? [row.repo?.executionHostId] : []))
  ).toEqual(['runtime:server', 'local'])
})
