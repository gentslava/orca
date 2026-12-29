import { orderMainWorktreeFirst } from '../../../../src/shared/sidebar-list/sections/section-order'
import { withFolderWorkspacesLast } from './folder-workspace-lane-order'
import type { Section, SectionRepo, Worktree } from './workspace-list-types'
import type { WorkspaceSortBy } from '../../../../src/shared/workspace-view/workspace-view-options'
import { getWorktreeRowIdentity } from '../row-presentation/worktree-host-row-identity'
import { getRepoExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import {
  buildProjectSections,
  getProjectGroupingForRepo,
  type ProjectGroupingIndex
} from '../../../../src/shared/sidebar-list/sections/project-section-grouping'
import { isRepoHidden } from '../../../../src/shared/project/catalog/hidden-projects'
import type { ProjectSectionCatalog } from '../project-sections/project-section-catalog'
import { withoutUnlistedHostPlaceholders } from '../project-sections/projects-listed-elsewhere'
import {
  planProjectGroupTree,
  bindGroupFolderRows,
  type GroupTreePlacement
} from '../project-sections/project-group-tree-sections'
import type { ProjectGroupSearchScope } from './workspace-list-search'

export type PlannedSection = Omit<Section, 'data'> & { data: Worktree[] }

export function makePlannedSection(
  key: string,
  title: string,
  data: readonly Worktree[],
  decoration: { icon?: 'pin'; repo?: SectionRepo } = {}
): PlannedSection {
  return {
    key,
    title,
    ...(decoration.icon ? { icon: decoration.icon } : {}),
    ...(decoration.repo ? { repo: decoration.repo } : {}),
    data: [...data]
  }
}

export function buildMobileRepoWorkspaceSections(args: {
  canonicalGroupWorktrees: readonly Worktree[]
  worktrees: readonly Worktree[]
  query: string
  listedFilterIds: readonly string[]
  sortMode: WorkspaceSortBy
  projectCatalog: ProjectSectionCatalog
  repoMap: Map<string, SectionRepo>
  projectIndex: ProjectGroupingIndex | null
  displayRootByIdentity: ReadonlyMap<string, Worktree>
  childrenByParentIdentity: ReadonlyMap<string, readonly Worktree[]>
  isHiddenRow: (worktree: Worktree) => boolean
  groupSearch: ProjectGroupSearchScope
  activityOnlyItems: readonly Worktree[]
}): { sections: PlannedSection[]; placements: Map<string, GroupTreePlacement> } {
  const {
    canonicalGroupWorktrees,
    worktrees,
    query,
    listedFilterIds,
    sortMode,
    projectCatalog,
    repoMap,
    projectIndex,
    displayRootByIdentity,
    childrenByParentIdentity,
    isHiddenRow,
    groupSearch,
    activityOnlyItems
  } = args
  const folderLane = bindGroupFolderRows(
    canonicalGroupWorktrees,
    projectCatalog.projectGroups,
    (w) => displayRootByIdentity.get(getWorktreeRowIdentity(w)) ?? w,
    childrenByParentIdentity,
    isHiddenRow
  )
  const representedRepoIds = new Set(worktrees.map((w) => w.repoId))
  const placeholderRepoIds = withoutUnlistedHostPlaceholders(
    projectCatalog.repos.filter(
      (repo) =>
        !representedRepoIds.has(repo.id) &&
        !isRepoHidden(repo) &&
        (listedFilterIds.length === 0 || listedFilterIds.includes(repo.id)) &&
        (!query ||
          groupSearch.matchesRepoName(repo) ||
          (repo.projectGroupId != null && groupSearch.matchedGroupIds.has(repo.projectGroupId)))
    ),
    folderLane.projectRows,
    (w) => folderLane.groupingRootOf(w).repoId,
    projectCatalog.unlistedHostIds,
    (repoId) => getProjectGroupingForRepo(repoId, repoMap, projectIndex).key
  ).map((repo) => repo.id)
  const projectSections = buildProjectSections({
    items: folderLane.projectRows,
    repoIdOf: (w) => w.repoId,
    repoOfItem: (w) =>
      projectCatalog.repos.find(
        (repo) => repo.id === w.repoId && getRepoExecutionHostId(repo) === (w.hostId ?? 'local')
      ),
    displayRepoIdOf: (w) => folderLane.groupingRootOf(w).repoId,
    repoMap,
    projectIndex,
    placeholderRepoIds,
    repoOrder: projectCatalog.repoOrder,
    projectOrderBy: projectCatalog.projectOrderBy
  })
  const projectSection = ([key, { label, items, repo }]: (typeof projectSections)[number]) => {
    const shown = items.filter((w) => !folderLane.bound.has(w))
    return {
      ...makePlannedSection(key, label, orderMainWorktreeFirst(shown, sortMode), { repo }),
      ...(shown.length < items.length ? { count: items.length } : {})
    }
  }
  return planProjectGroupTree({
    entries: projectSections,
    catalog: projectCatalog,
    folderRowsByGroupId: folderLane.folderRowsByGroupId,
    activityOnlyItems,
    repoMap,
    narrowed: query.length > 0 || listedFilterIds.length > 0,
    projectSection,
    groupSection: (key, title, rows) =>
      makePlannedSection(key, title, withFolderWorkspacesLast(rows))
  })
}
