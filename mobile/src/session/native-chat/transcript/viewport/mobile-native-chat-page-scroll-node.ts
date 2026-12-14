import type { MobileNativeChatScrollNode } from './mobile-native-chat-reading-place'
import type { MobileNativeChatScrollEventTarget } from './mobile-native-chat-scroll-gesture'

export type MobileNativeChatPageScroller = MobileNativeChatScrollNode &
  MobileNativeChatScrollEventTarget
// RN 0.88 types these handles as native tags; on web they are the DOM nodes this list observes.
export function isMobileNativeChatPageScroller(
  node: unknown
): node is MobileNativeChatPageScroller {
  return typeof node === 'object' && node !== null && 'addEventListener' in node
}
export function mobileNativeChatPageElement(node: unknown): Element | null {
  return typeof Element !== 'undefined' && node instanceof Element ? node : null
}
