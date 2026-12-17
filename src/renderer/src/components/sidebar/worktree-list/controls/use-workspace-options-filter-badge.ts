import { useMemo } from 'react'
import {
  canHidePoppedOut,
  isProjectWindow,
  isSingleWorkspaceWindow
} from '@/lib/workspace/ownership/window-ownership-client'
import { useAppStore } from '@/store'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import { summarizeActiveWorkspaceFilters } from '../../../../../../shared/workspace-view/workspace-row-filters'
import { isRepoHidden } from '../../../../../../shared/project/catalog/hidden-projects'
import { selectSidebarFilterState, sidebarWorkspaceRowFilters } from './sidebar-filter-actions'

export function useWorkspaceOptionsFilterBadge(selectionOnly = false): {
  hasAnyFilter: boolean
  activeFilterCount: number
  showClearProjectFilter: boolean
} {
  const projectScoped = isProjectWindow() || isSingleWorkspaceWindow()
  const canHide = canHidePoppedOut()
  const filterState = useAppStore(selectSidebarFilterState)
  const repos = useAppStoreFields(['filterRepoIds', 'repos'], (s) =>
    !projectScoped && s.filterRepoIds.length > 0 ? s.repos : null
  )
  const { listedRepoIds, hiddenRepoIds } = useMemo(() => {
    const listedRepoIds: string[] = []
    const hiddenRepoIds = new Set<string>()
    if (repos) {
      for (const repo of repos) {
        if (isRepoHidden(repo)) {
          hiddenRepoIds.add(repo.id)
        } else {
          listedRepoIds.push(repo.id)
        }
      }
      if (hiddenRepoIds.size > 0) {
        // A project ID is fully hidden only when every registration is hidden.
        for (const id of listedRepoIds) {
          hiddenRepoIds.delete(id)
        }
      }
    }
    return { listedRepoIds, hiddenRepoIds }
  }, [repos])
  return useMemo(() => {
    const filters = sidebarWorkspaceRowFilters(filterState, { ignoreProjectAndHost: projectScoped })
    const { activeFilterCount, projectFilterCount, showClearProjectFilter } =
      summarizeActiveWorkspaceFilters(filters, listedRepoIds, (id) => hiddenRepoIds.has(id))
    const poppedOutCount = canHide && filterState.hidePoppedOutWorkspaces === true ? 1 : 0
    const totalActiveFilterCount = selectionOnly
      ? projectFilterCount + Number(!!filters.visibleHostIds)
      : activeFilterCount + poppedOutCount
    return {
      hasAnyFilter: totalActiveFilterCount > 0,
      activeFilterCount: totalActiveFilterCount,
      showClearProjectFilter: !projectScoped && showClearProjectFilter
    }
  }, [canHide, filterState, listedRepoIds, hiddenRepoIds, projectScoped, selectionOnly])
}
