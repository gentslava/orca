import { FolderInput } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { ChatFolder } from '#shared/conversation-folders'

type Props = {
  currentFolderId: string
  folders: readonly ChatFolder[]
  names: ReadonlyMap<string, string>
  rootLabel: string
  onAssign: (folderId: string) => void
}

export function ConversationFolderMoveMenu({
  currentFolderId,
  folders,
  names,
  rootLabel,
  onAssign
}: Props) {
  const t = useTranslate()
  const label = t('conversationFolders.move', 'Move chat to folder')
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={label}>
              <FolderInput className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="max-w-xs">
        <DropdownMenuItem disabled={!currentFolderId} onSelect={() => onAssign('')}>
          {rootLabel}
        </DropdownMenuItem>
        {folders.map((folder) => (
          <DropdownMenuItem
            key={folder.id}
            disabled={currentFolderId === folder.id}
            onSelect={() => onAssign(folder.id)}
          >
            <span className="break-words">{names.get(folder.id)}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
