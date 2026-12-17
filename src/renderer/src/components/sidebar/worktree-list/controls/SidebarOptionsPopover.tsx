import React, { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverAnchor } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useLatchedOpen } from '@/app-shell/root-surfaces/use-latched-open'

/** A one-off note anchored to the options button; opening the menu dismisses it. */
export type SidebarOptionsHint = {
  open: boolean
  onDismiss: () => void
  content: React.ReactNode
}

/** A sidebar section's options button (sliders) and the popover it opens. */
export function SidebarOptionsPopover({
  ariaLabel,
  tooltip,
  preserveWorkspaceBoardOpen = false,
  onMenuOpenChange,
  hint,
  fixedHeader = false,
  children
}: {
  ariaLabel: string
  tooltip: string
  preserveWorkspaceBoardOpen?: boolean
  onMenuOpenChange?: (open: boolean) => void
  hint?: SidebarOptionsHint
  fixedHeader?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [placement, setPlacement] = useState<{ top: number; offset: number }>()
  useLayoutEffect(() => {
    const trigger = triggerRef.current
    const viewport = trigger?.ownerDocument.defaultView
    if (!open || !fixedHeader || !trigger || !viewport) {
      return
    }
    // Anchor both views at the same height and leave at least half the window for long menus.
    const measure = () => {
      const anchor = trigger.getBoundingClientRect().top
      const top = Math.min(anchor, Math.floor(viewport.innerHeight / 2))
      setPlacement({ top, offset: top - anchor })
    }
    measure()
    viewport.addEventListener('resize', measure)
    return () => viewport.removeEventListener('resize', measure)
  }, [open, fixedHeader])
  const hasOpened = useLatchedOpen(open)
  const hintOpen = hint?.open === true
  const dismissHint = hint?.onDismiss
  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (next) {
        dismissHint?.()
      }
      setOpen(next)
      onMenuOpenChange?.(next)
    },
    [dismissHint, onMenuOpenChange]
  )
  const preserveOpen = preserveWorkspaceBoardOpen ? '' : undefined
  return (
    <Popover
      open={hintOpen}
      onOpenChange={(next) => {
        if (!next) {
          dismissHint?.()
        }
      }}
    >
      <DropdownMenu modal={false} open={open} onOpenChange={handleOpenChange}>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <PopoverAnchor asChild>
                <Button
                  ref={triggerRef}
                  variant="ghost-muted"
                  size="icon-xs"
                  type="button"
                  aria-label={ariaLabel}
                  data-workspace-board-preserve-open={preserveOpen}
                >
                  <SlidersHorizontal className="size-3.5" strokeWidth={2.25} />
                </Button>
              </PopoverAnchor>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {tooltip}
          </TooltipContent>
        </Tooltip>
        {hasOpened ? (
          <DropdownMenuContent
            side="right"
            align="start"
            sideOffset={8}
            alignOffset={fixedHeader ? placement?.offset : undefined}
            collisionPadding={fixedHeader ? { top: placement?.top ?? 0, bottom: 8 } : undefined}
            sticky={fixedHeader ? 'always' : 'partial'}
            className={fixedHeader ? 'flex w-72 flex-col overflow-hidden' : 'w-72'}
            data-workspace-board-preserve-open={preserveOpen}
          >
            {children}
          </DropdownMenuContent>
        ) : null}
      </DropdownMenu>
      {hintOpen ? hint?.content : null}
    </Popover>
  )
}
