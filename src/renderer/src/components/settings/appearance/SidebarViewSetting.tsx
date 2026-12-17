import type React from 'react'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useTranslate } from '@/i18n/use-translate'
import { useSidebarViewTitles } from '@/components/sidebar/chrome/sidebar-view-titles'
import type { SidebarView } from '../../../../../shared/ui-chrome/sidebar-body'
import { SettingsRow, SettingsSegmentedControl } from '../form-controls/SettingsFormControls'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { getSidebarViewEntry } from './appearance-sidebar-search'

export function SidebarViewSetting({
  forceVisible = false
}: {
  forceVisible?: boolean
}): React.JSX.Element {
  const sidebarView = useAppStoreKey('sidebarView')
  const chooseSidebarView = appStoreActions.chooseSidebarView
  const t = useTranslate()
  const titles = useSidebarViewTitles()
  const entry = getSidebarViewEntry(t)
  return (
    <SearchableSetting {...entry} forceVisible={forceVisible}>
      <SettingsRow
        label={entry.title}
        description={entry.description}
        control={
          <SettingsSegmentedControl<SidebarView>
            size="sm"
            value={sidebarView}
            onChange={chooseSidebarView}
            ariaLabel={entry.title}
            options={[
              { value: 'workspaces', label: titles.workspaces },
              { value: 'conversations', label: titles.conversations }
            ]}
          />
        }
      />
    </SearchableSetting>
  )
}
