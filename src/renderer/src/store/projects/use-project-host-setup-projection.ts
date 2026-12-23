import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useMemo } from 'react'
import { getProjectGroupingSettings } from '../../../../shared/project/grouping/project-grouping-settings'
import { useAppStore } from '../index'
import { getProjectHostSetupProjectionFromState } from './project-host-setup-selector'

export const useProjectHostSetupProjection = () =>
  useAppStore((s) => getProjectHostSetupProjectionFromState(s))

export function useProjectGroupingProjection() {
  const projection = useProjectHostSetupProjection()
  const settings = useAppStoreKey('settings')
  const personalProjectOrder = useAppStoreKey('personalProjectOrder')
  const groupingSettings = getProjectGroupingSettings(settings)
  return useMemo(
    () => ({
      projects: projection.projects,
      projectHostSetups: projection.setups,
      groupingSettings,
      personalProjectOrder
    }),
    [projection, groupingSettings, personalProjectOrder]
  )
}
