import { agentListStatusNeedsYou } from '#shared/agent-status/presentation/agent-list-status'
import { createNonSecureContextUuid } from '#shared/identifiers/non-secure-context-uuid'
import { useRef, useState, type ReactNode } from 'react'
import { ChevronRight, Folder, FolderPlus, MoreHorizontal } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { ProjectGroupNameDialog } from './worktree-list/rows/ProjectGroupNameDialog'
import { ConversationFolderMoveMenu } from './ConversationFolderMoveMenu'
import type { AiVaultSession } from '#shared/ai-vault/contracts/ai-vault-types'
import type { ChatFolder, FolderTree, FolderChange } from '#shared/conversation-folders'
import { conversationPreferenceKey } from '#shared/conversation-navigation-preferences'
import type { AgentDotState } from '@/components/agent/status/AgentStateDot'
import { PROJECT_CONVERSATION_PAGE_SIZE } from '#shared/project-conversation-list'

type Props = {
  tree: FolderTree
  sessions: AiVaultSession[]
  save: (change: FolderChange) => Promise<boolean>
  renderRow: (session: AiVaultSession, move?: ReactNode) => ReactNode
  getStatus: (session: AiVaultSession) => AgentDotState | null
  revision: number
}

export function ConversationFolders({
  tree,
  sessions,
  save,
  renderRow,
  getStatus,
  revision
}: Props) {
  const t = useTranslate()
  const [editing, setEditing] = useState<{ folder: ChatFolder; create: boolean } | null>(null)
  const [sizes, setSizes] = useState<Record<string, number>>({})
  const drag = useRef<{ key: string; revision: number } | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const buckets = new Map<string, AiVaultSession[]>()
  const parents = new Map(tree.folders.map((f) => [f.id, f]))
  const alerts = new Map<string, Set<string>>()
  const byParent = new Map<string | null, ChatFolder[]>()
  const names = new Map<string, string>()
  for (const f of tree.folders) {
    const siblings = byParent.get(f.parent) ?? []
    siblings.push(f)
    byParent.set(f.parent, siblings)
    names.set(f.id, f.parent ? `${names.get(f.parent)} / ${f.name}` : f.name)
  }
  for (const session of sessions) {
    const key = conversationPreferenceKey(session)
    const id = tree.members[key] ?? ''
    const bucket = buckets.get(id) ?? []
    bucket.push(session)
    buckets.set(id, bucket)
    const status = getStatus(session)
    if (status && agentListStatusNeedsYou(status)) {
      let current: string | null = id
      while (current !== null) {
        const set = alerts.get(current) ?? new Set<string>()
        set.add(key)
        alerts.set(current, set)
        current = parents.get(current)?.parent ?? null
      }
    }
  }
  const root = t('conversationFolders.root', 'Unfiled')
  const assign = (key: string, id: string) =>
    void save({ action: 'assign', key, target: id || null })
  const dropTarget = (id: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!drag.current || drag.current.revision !== revision) {
        return
      }
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      setOver(id)
    },
    onDragLeave: (e: React.DragEvent) => {
      if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) {
        return
      }
      setOver((current) => (current === id ? null : current))
    },
    onDrop: (e: React.DragEvent) => {
      if (!drag.current || drag.current.revision !== revision) {
        return
      }
      e.preventDefault()
      e.stopPropagation()
      assign(drag.current.key, id)
      drag.current = null
      setOver(null)
    }
  })
  const rows = (id: string) => {
    const list = buckets.get(id) ?? []
    const size = sizes[id] ?? PROJECT_CONVERSATION_PAGE_SIZE
    return (
      <>
        {list.slice(0, size).map((session) => {
          const key = conversationPreferenceKey(session)
          return (
            <div
              key={key}
              draggable
              onDragStart={(event) => {
                drag.current = { key, revision }
                event.dataTransfer.setData('application/x-orca-conversation', 'move')
                event.dataTransfer.effectAllowed = 'move'
              }}
              onDragEnd={() => {
                drag.current = null
                setOver(null)
              }}
            >
              {renderRow(
                session,
                <ConversationFolderMoveMenu
                  currentFolderId={id}
                  folders={tree.folders}
                  names={names}
                  rootLabel={root}
                  onAssign={(folderId) => assign(key, folderId)}
                />
              )}
            </div>
          )
        })}
        {list.length > size ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-6"
            onClick={() => setSizes({ ...sizes, [id]: size + PROJECT_CONVERSATION_PAGE_SIZE })}
          >
            {t('projectConversations.showMore', 'Show more')}
          </Button>
        ) : null}
      </>
    )
  }
  const add = t('conversationFolders.add', 'New folder')
  const rename = t('conversationFolders.rename', 'Rename folder')
  const children = (parent: string | null, depth: number): ReactNode => {
    const siblings = byParent.get(parent) ?? []
    return siblings.map((f, i) => {
      const { id, name, collapsed } = f
      const count = alerts.get(id)?.size ?? 0
      return (
        <div key={id} className="ml-3">
          <div
            {...dropTarget(id)}
            className={`group/folder flex min-w-0 items-center rounded-md hover:bg-sidebar-accent ${
              over === id ? 'bg-sidebar-accent ring-1 ring-ring' : ''
            }`}
          >
            <button
              type="button"
              className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 text-left text-sm text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring"
              aria-expanded={!collapsed}
              onClick={() => void save({ action: 'collapse', id, collapsed: !collapsed })}
            >
              <ChevronRight
                className={`size-3 shrink-0 text-muted-foreground ${collapsed ? '' : 'rotate-90'}`}
              />
              <Folder className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate font-medium">{name}</span>
              {count > 0 ? (
                <span
                  className="ml-auto text-xs tabular-nums text-(--status-warning)"
                  aria-label={`${t('projectConversations.needsYou', 'Needs you')} ${count}`}
                >
                  {count}
                </span>
              ) : null}
            </button>
            <span className="shrink-0 opacity-0 transition-opacity group-hover/folder:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100 [@media(hover:none)]:opacity-100">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={t('conversationFolders.options', 'Folder options for {{name}}', {
                      name
                    })}
                  >
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    disabled={depth >= 4}
                    onSelect={() => setEditing({ folder: f, create: true })}
                  >
                    <FolderPlus />
                    {add}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setEditing({ folder: f, create: false })}>
                    {rename}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={i === 0}
                    onSelect={() => void save({ action: 'order', id, direction: -1 })}
                  >
                    {t('projectConversations.moveUp', 'Move up')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={i === siblings.length - 1}
                    onSelect={() => void save({ action: 'order', id, direction: 1 })}
                  >
                    {t('projectConversations.moveDown', 'Move down')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={byParent.has(id)}
                    onSelect={() => void save({ action: 'remove', id })}
                  >
                    {t('conversationFolders.remove', 'Remove folder and keep chats')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </span>
          </div>
          {!collapsed ? (
            <>
              {children(id, depth + 1)}
              {rows(id)}
            </>
          ) : null}
        </div>
      )
    })
  }
  return (
    <>
      {children(null, 1)}
      <div
        {...dropTarget('')}
        className={`ml-3 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground ${
          over === '' ? 'bg-sidebar-accent ring-1 ring-ring' : ''
        }`}
      >
        {root}
      </div>
      {rows('')}
      {editing ? (
        <ProjectGroupNameDialog
          open
          title={editing.create ? add : rename}
          description={names.get(editing.folder.id) ?? editing.folder.name}
          initialName={editing.create ? '' : editing.folder.name}
          confirmLabel={editing.create ? add : rename}
          onOpenChange={(open) => {
            if (!open) {
              setEditing(null)
            }
          }}
          onSubmit={async (name) => {
            const ok = await save(
              editing.create
                ? {
                    action: 'create',
                    parent: editing.folder.id,
                    id: createNonSecureContextUuid(),
                    name
                  }
                : { action: 'rename', id: editing.folder.id, name }
            )
            if (!ok) {
              throw new Error('Folder edit rejected')
            }
          }}
        />
      ) : null}
    </>
  )
}
