import { Easing } from 'react-native'
import {
  CONTENT_RESIZE_MS,
  SHEET_CURVE,
  SHEET_PRESENT_MS
} from '../../../../components/motion/sheet-motion-values'
import { readReduceMotion } from '../../../../platform/accessibility/use-reduced-motion.web'
import type { CommittedChatRows } from './mobile-native-chat-user-rows'

let curve: ((t: number) => number) | null = null
// Built on first use, so modules that only import this one don't need RN's Easing.
const ease01 = (t: number): number => (curve ??= Easing.bezier(...SHEET_CURVE))(t)

export type MobileNativeChatPinScroller = {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  getBoundingClientRect: () => { top: number; bottom: number }
}
type Box = HTMLElement
type Ease = { from: number; start: number; ms: number }

export type MobileNativeChatSendPin<
  S extends MobileNativeChatPinScroller = MobileNativeChatPinScroller
> = {
  /** Before a send: no-op when bottom cushion pinning is disabled. */
  expect: () => void
  /** The send failed: no row is coming. */
  forget: () => void
  /** The send was answered: kept for caller compatibility. */
  answered: () => void
  /** Each layout before paint; resets any active glide on chat switch. */
  layout: (s: S) => boolean
  /** The reader asked for the latest. */
  easeToEnd: (s: S) => void
  /** Reader input stops any ease where it is; returns which glide was stopped, if any. */
  interrupt: () => 'row' | 'end' | null
  /** The sent row that has room below it for its reply. */
  pinnedRow: () => string | null
  /** An ease is moving the scroll, so its offsets are not the reader's distance from the end. */
  easing: () => boolean
  /** At rest, drops the room once its empty part is off screen; always false with cushion disabled. */
  dropRoom: (s: S) => boolean
  dispose: () => void
}

/** Longer moves take longer, from a content resize to a sheet's entrance. */
export function mobileNativeChatScrollEaseMs(distance: number, viewHeight: number): number {
  if (readReduceMotion() || distance < 1) {
    return 0
  }
  const share = Math.min(1, distance / Math.max(1, viewHeight))
  return Math.round(CONTENT_RESIZE_MS + (SHEET_PRESENT_MS - CONTENT_RESIZE_MS) * share)
}

/** Keeps mobile chat naturally bottom-anchored on send (no empty bottom cushion) while preserving easeToEnd. */
export function createMobileNativeChatSendPin<S extends MobileNativeChatPinScroller>(deps: {
  rowBox: () => Box | null
  scroller: () => S | null
  latest: () => CommittedChatRows
  write: (s: S, to: number) => void
  resting: () => boolean
  /** The sent turn still runs; kept for caller compatibility. */
  turnLive: () => boolean
  onPinned: () => void
  /** The pin's ease finished: kept for caller compatibility. */
  onSettled: (s: S) => void
  /** The sent row left the chat: kept for caller compatibility. */
  onGone?: (fromEnd: number) => void
  /** Hold the window's first row: kept for caller compatibility. */
  anchorWindow: () => void
}): MobileNativeChatSendPin<S> {
  let ease: Ease | null = null
  let scope = ''
  let frame: number | null = null

  const stopFrames = (): void => {
    if (frame !== null) {
      cancelAnimationFrame(frame)
      frame = null
    }
  }

  const step = (s: S): void => {
    if (!ease) {
      return
    }
    const p = ease.ms <= 0 ? 1 : Math.min(1, (performance.now() - ease.start) / ease.ms)
    deps.write(s, ease.from * (1 - ease01(p)))
    if (p >= 1) {
      ease = null
      stopFrames()
    }
  }

  const run = (): void => {
    stopFrames()
    const tick = (): void => {
      frame = null
      const s = deps.scroller()
      if (s && ease) {
        step(s)
        if (ease) {
          frame = requestAnimationFrame(tick)
        }
      }
    }
    frame = requestAnimationFrame(tick)
  }

  const reset = (): void => {
    ease = null
    stopFrames()
  }

  return {
    // Fork preference: stay naturally bottom-anchored on send with no empty full-viewport cushion.
    expect: () => {},
    forget: () => {},
    answered: () => {},
    layout: () => {
      const nextScope = deps.latest().rowKeys.scope
      if (nextScope !== scope) {
        scope = nextScope
        reset()
      }
      return false
    },
    easeToEnd: (s) => {
      ease = null
      const far = -s.clientHeight
      if (s.scrollTop < far) {
        deps.write(s, far)
      }
      const from = s.scrollTop
      ease = {
        from,
        start: performance.now(),
        ms: mobileNativeChatScrollEaseMs(-from, s.clientHeight)
      }
      step(s)
      if (ease) {
        run()
      }
    },
    interrupt: () => {
      if (!ease) {
        return null
      }
      ease = null
      stopFrames()
      return 'end'
    },
    pinnedRow: () => null,
    easing: () => ease !== null,
    dropRoom: () => false,
    dispose: reset
  }
}
