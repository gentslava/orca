import { useImperativeHandle, useRef } from 'react'
import type { ProjectConversationListProps } from './ProjectConversationList'

export function useConversationKeyboard(keyboardRef: ProjectConversationListProps['keyboardRef']) {
  const listRef = useRef<HTMLDivElement>(null)
  useImperativeHandle(keyboardRef, () => ({
    handleKeyDown: (event) => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const buttons = Array.from(
          listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-conversation-open]') ??
            []
        )
        const focused = document.activeElement
        const index = focused instanceof HTMLButtonElement ? buttons.indexOf(focused) : -1
        const next =
          index === -1
            ? event.key === 'ArrowDown'
              ? 0
              : buttons.length - 1
            : Math.max(
                0,
                Math.min(buttons.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))
              )
        if (buttons[next]) {
          event.preventDefault()
          buttons[next].focus()
        }
      }
    }
  }))
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') ||
      event.target instanceof HTMLInputElement
    ) {
      return
    }
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-conversation-open]')
    )
    const focused = document.activeElement
    const index = focused instanceof HTMLButtonElement ? buttons.indexOf(focused) : -1
    const target = buttons[index + (event.key === 'ArrowDown' ? 1 : -1)]
    if (target) {
      event.preventDefault()
      target.focus()
    }
  }
  return { listRef, onKeyDown }
}
