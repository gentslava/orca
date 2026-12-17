import { DropdownMenuLabel } from '@/components/ui/dropdown-menu'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
import { SIDEBAR_VIEWS, type SidebarView } from '../../../../../../shared/ui-chrome/sidebar-body'
import { useSidebarViewTitles } from '../../chrome/sidebar-view-titles'

export function SidebarViewToggle({ view }: { view: SidebarView }) {
  const t = useTranslate()
  const titles = useSidebarViewTitles()
  const label = t('auto.components.activity.ActivityPrototypePage.viewSection', 'View')
  return (
    <>
      <DropdownMenuLabel>{label}</DropdownMenuLabel>
      <div className="px-2 pt-0.5 pb-1">
        <ToggleGroup
          type="single"
          aria-label={label}
          value={view}
          onValueChange={(next) => {
            if (next === 'workspaces' || next === 'conversations') {
              appStoreActions.chooseSidebarView(next)
            }
          }}
          variant="outline"
          size="xs"
          density="compact"
          className="h-6 w-full justify-stretch"
        >
          {SIDEBAR_VIEWS.map((id) => (
            <ToggleGroupItem key={id} value={id} className="grow basis-0">
              <span className="truncate">{titles[id]}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
    </>
  )
}
