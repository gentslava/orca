import { Suspense, useMemo, useState } from 'react'
import { Archive } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { resolveVisibleWorkspaceHostIds } from '../../../../shared/workspace-view/workspace-host-visibility'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { SIDEBAR_HEADER_REVEAL_ON_HOVER_CLASS } from './sidebar-header-reveal'
import { SidebarProjectsListSlot } from './SidebarBotsSplit'

const ConversationHistory = lazyWithRetry(
  () => import('../right-sidebar/ai-vault/panel/AiVaultPanel')
)

export function SidebarConversationsList({
  actionsTarget,
  botsShown,
  collapsed,
  onOpen
}: {
  actionsTarget: HTMLDivElement | null
  botsShown: boolean
  collapsed: boolean
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [archived, setArchived] = useState(false)
  const archiveLabel = t('projectConversations.archived', 'Archived')
  const hostIds = useAppStoreKey('visibleWorkspaceHostIds')
  const hostScope = useAppStoreKey('workspaceHostScope')
  const visibleHostIds = useMemo(
    () => resolveVisibleWorkspaceHostIds(hostIds, hostScope),
    [hostIds, hostScope]
  )
  return (
    <SidebarProjectsListSlot botsShown={botsShown} collapsed={collapsed}>
      <Suspense fallback={<div className="min-h-0 flex-1" />}>
        <ConversationHistory
          conversationNavigation
          conversationFilters={{
            archived,
            visibleHostIds,
            onClearArchived: () => setArchived(false)
          }}
          onSessionOpened={onOpen}
          headerActionsTarget={actionsTarget}
          headerAction={
            <span className={cn('inline-flex shrink-0', SIDEBAR_HEADER_REVEAL_ON_HOVER_CLASS)}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant={archived ? 'sidebar-chip-filled' : 'ghost-muted'}
                    size="icon-xs"
                    aria-label={archiveLabel}
                    aria-pressed={archived}
                    onClick={(event) => {
                      setArchived((current) => !current)
                      // A pointer click must not keep focus and pin the button alone after hover leaves.
                      if (event.detail > 0) {
                        event.currentTarget.blur()
                      }
                    }}
                  >
                    <Archive className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {archived ? t('projectConversations.allChats', 'Chats') : archiveLabel}
                </TooltipContent>
              </Tooltip>
            </span>
          }
        />
      </Suspense>
    </SidebarProjectsListSlot>
  )
}
