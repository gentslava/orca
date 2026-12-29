import type { NativeChatMessage } from '../../../../../../src/shared/native-chat/native-chat-types'

export function mobileNativeChatRowId(key: string): string {
  return `chat-row:${key}`
}

export type CommittedChatRows = {
  rows: readonly NativeChatMessage[]
  keys: readonly string[]
  /** The first row drawn. */
  first: number
  rowKeys: { scope: string; current: (key: string) => string | undefined }
}

// Rows draw in order and the sent one is near the end, so search from there; never build a selector from a key.
export function rowElement(box: HTMLElement, key: string): HTMLElement | null {
  const id = mobileNativeChatRowId(key)
  for (let el = box.lastElementChild; el; el = el.previousElementSibling) {
    if (el.getAttribute('data-testid') === id && el instanceof HTMLElement) {
      return el
    }
  }
  return null
}
