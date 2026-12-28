import { Archive, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { PROJECT_ORDER_OPTIONS } from './worktree-list/controls/sidebar-workspace-option-items'
import { ProjectOrderMenuItems } from './ProjectOrderMenuItems'
import { HiddenConversationProjects } from './HiddenConversationProjects'

type Props = {
  order: string
  archived: boolean
  loading: boolean
  hasVisibleGroups: boolean
  hiddenProjects?: Record<string, string>
  onToggleArchived: () => void
  onRestoreProject?: (key: string, label: string) => void
}

export function ProjectConversationHeader({
  order,
  archived,
  loading,
  hasVisibleGroups,
  hiddenProjects,
  onToggleArchived,
  onRestoreProject
}: Props): React.JSX.Element {
  const t = useTranslate()
  const orderLabels = new Map<string, string>(
    PROJECT_ORDER_OPTIONS.map(({ id, label }) => [id, label])
  )
  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-1 px-3 py-1.5 text-xs text-muted-foreground">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="xs"
              className="min-w-0"
              aria-label={t('projectConversations.projectOrder', 'Project order')}
            >
              {orderLabels.get(order)}
              <ChevronDown className="size-3" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <ProjectOrderMenuItems />
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="xs" aria-pressed={archived} onClick={onToggleArchived}>
          <Archive className="size-3.5" />
          {archived
            ? t('projectConversations.allChats', 'Chats')
            : t('projectConversations.archived', 'Archived')}
        </Button>
      </div>
      {loading && hasVisibleGroups ? (
        <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
          {t('projectConversations.loading', 'Loading chats…')}
        </p>
      ) : null}
      <div className="flex justify-end px-3">
        <HiddenConversationProjects projects={hiddenProjects} onRestore={onRestoreProject} />
      </div>
    </>
  )
}
