import { useState } from 'react'
import { ConversationWorkspaceBadges } from './ConversationWorkspaceBadges'
import { Archive, ArchiveRestore, Pin, PinOff, Check } from 'lucide-react'
import { appStoreActions } from '@/store/actions'
import { MarkUnreadIcon } from '@/components/icons/MarkUnreadIcon'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { ConversationIndicator, useConversationAttention } from './ProjectConversationAttention'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { ForkMarkedName } from '@/components/native-chat/fork/ForkMarkedName'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { AgentDotState } from '@/components/agent/status/AgentStateDot'
import type { ConversationPreference } from '../../../../shared/conversation-navigation-preferences'
import { projectConversationTitle } from '../../../../shared/project-conversation-list'
import { useAiVaultSessionDisplayTitle } from '../right-sidebar/ai-vault/session-list/use-ai-vault-session-display-title'

export function ProjectConversationRow({
  session,
  workspaceId,
  preference,
  selected,
  paneKey,
  liveState,
  onOpen,
  onPreference
}: {
  session: AiVaultSession
  workspaceId?: string
  preference?: ConversationPreference
  selected: boolean
  paneKey?: string
  liveState: AgentDotState | null
  onOpen: () => void
  onPreference: (patch: ConversationPreference) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const { title: savedTitle, forked } = useAiVaultSessionDisplayTitle(session)
  const title =
    projectConversationTitle(session, savedTitle) ||
    t('projectConversations.untitled', 'Untitled chat')
  const attention = useConversationAttention(session, paneKey)
  const unread = attention?.unread ?? false
  const readKey = attention?.readKey
  const [busy, setBusy] = useState(false)
  const pinned = preference?.pinned === true
  const archived = preference?.archived === true
  const pinLabel = pinned
    ? t('projectConversations.unpin', 'Unpin chat')
    : t('projectConversations.pin', 'Pin chat')
  const archiveLabel = archived
    ? t('projectConversations.restore', 'Restore chat')
    : t('projectConversations.archive', 'Archive chat')
  const change = async (patch: ConversationPreference) => {
    if (busy) {
      return
    }
    setBusy(true)
    await onPreference(patch).finally(() => setBusy(false))
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          data-conversation-id={session.id}
          data-current={selected || undefined}
          className={cn(
            'group/chat relative flex min-h-8 min-w-0 items-center rounded-md pl-7 pr-1',
            selected
              ? 'bg-worktree-sidebar-foreground/10 font-medium text-worktree-sidebar-foreground'
              : 'text-worktree-sidebar-foreground hover:bg-worktree-sidebar-foreground/5 focus-within:bg-worktree-sidebar-foreground/5'
          )}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                data-conversation-open=""
                onClick={onOpen}
                aria-current={selected ? 'page' : undefined}
                className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pr-1 group-hover/chat:pr-12 group-focus-within/chat:pr-12 [@media(hover:none)]:pr-12 text-left text-[13px] leading-5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring rounded-sm"
              >
                <span className="absolute left-0 flex w-7 items-center justify-center">
                  <ConversationIndicator status={attention?.status ?? liveState} unread={unread} />
                </span>
                <span
                  aria-hidden="true"
                  className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground"
                >
                  <AgentIcon agent={session.agent} size={14} />
                </span>
                <span className={cn('min-w-0 flex-1 truncate', unread && 'font-semibold')}>
                  {forked ? <ForkMarkedName name={title} /> : title}
                </span>
                {workspaceId && (
                  <ConversationWorkspaceBadges
                    workspaceId={workspaceId}
                    hostId={session.executionHostId}
                  />
                )}
                {pinned ? (
                  <Pin aria-label={pinLabel} className="size-3 shrink-0 text-muted-foreground" />
                ) : null}
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">{title}</TooltipContent>
          </Tooltip>
          <div className="absolute right-1 inset-y-0 flex shrink-0 items-center opacity-0 group-hover/chat:opacity-100 group-focus-within/chat:opacity-100 [@media(hover:none)]:opacity-100">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  disabled={busy}
                  aria-label={pinLabel}
                  onClick={() => void change({ pinned: !pinned })}
                >
                  {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{pinLabel}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  disabled={busy}
                  aria-label={archiveLabel}
                  onClick={() => void change({ archived: !archived })}
                >
                  {archived ? (
                    <ArchiveRestore className="size-3.5" />
                  ) : (
                    <Archive className="size-3.5" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{archiveLabel}</TooltipContent>
            </Tooltip>
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {readKey ? (
          <ContextMenuItem
            onSelect={() =>
              unread
                ? appStoreActions.acknowledgeAgents([readKey], undefined, 'explicit')
                : appStoreActions.unacknowledgeAgents([readKey])
            }
          >
            {unread ? <Check /> : <MarkUnreadIcon />}
            {unread
              ? t('activityInbox.markRead', 'Mark as read')
              : t('activityInbox.markUnread', 'Mark as unread')}
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem disabled={busy} onSelect={() => void change({ pinned: !pinned })}>
          {pinned ? <PinOff /> : <Pin />}
          {pinLabel}
        </ContextMenuItem>
        <ContextMenuItem disabled={busy} onSelect={() => void change({ archived: !archived })}>
          {archived ? <ArchiveRestore /> : <Archive />}
          {archiveLabel}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
