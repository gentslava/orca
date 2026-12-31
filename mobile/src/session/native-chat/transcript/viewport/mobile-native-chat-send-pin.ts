import { scrollEase, scrollEaseMs } from '../../../../components/motion/scroll-ease.web'
import type { CommittedChatRows } from './mobile-native-chat-user-rows'

export type MobileNativeChatPinScroller = {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  getBoundingClientRect: () => { top: number; bottom: number }
}
type Box = HTMLElement
type Ease = { kind: 'end'; from: number; start: number; ms: number }

/** A shortened chat clamps the scroll; go on from there so regrowth cannot throw the ease back up. */
function rebaseEndEase(ease: Ease, s: MobileNativeChatPinScroller): Ease {
  const limit = Math.min(0, s.clientHeight - s.scrollHeight)
  const now = performance.now()
  const p = ease.ms <= 0 ? 1 : Math.min(1, (now - ease.start) / ease.ms)
  if (ease.from * (1 - scrollEase(p)) >= limit) {
    return ease
  }
  return { kind: 'end', from: limit, start: now, ms: scrollEaseMs(-limit, s.clientHeight) }
}

export type MobileNativeChatSendPin<
  S extends MobileNativeChatPinScroller = MobileNativeChatPinScroller
> = {
  /** Before a send: no-op when bottom cushion pinning is disabled. */
  expect: () => void
  /** The send failed: no row is coming. */
  forget: () => void
  /** The send was answered: kept for caller compatibility. */
  answered: (messageId?: string) => boolean
  /** Each layout before paint; resets any active glide on chat switch. */
  layout: (s: S) => boolean
  /** Only gives the room the size it needs in this view. */
  fitRoom: (s: S) => void
  /** The reader asked for the latest. */
  easeToEnd: (s: S) => void
  /** Reader input stops any ease where it is; returns which glide was stopped, if any. */
  interrupt: () => 'row' | 'end' | null
  /** The sent row that has room below it for its reply. */
  pinnedRow: () => string | null
  /** An ease is moving the scroll, so its offsets are not the reader's distance from the end. */
  easing: () => boolean
  /** The next layout reads where rows are, for a sent row or the room below it. */
  placing: () => boolean
  /** At rest, drops the room once its empty part is off screen; always false with cushion disabled. */
  dropRoom: (s: S) => boolean
  dispose: () => void
}

/** What the composer covers of the view: the scroller runs on under it by its own padding. */
export const underComposer = (s: MobileNativeChatPinScroller): number =>
  s instanceof HTMLElement ? Number.parseFloat(s.style.paddingBottom) || 0 : 0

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
    ease = rebaseEndEase(ease, s)
    const p = ease.ms <= 0 ? 1 : Math.min(1, (performance.now() - ease.start) / ease.ms)
    deps.write(s, ease.from * (1 - scrollEase(p)))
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
    answered: () => false,
    layout: () => {
      const nextScope = deps.latest().rowKeys.scope
      if (nextScope !== scope) {
        scope = nextScope
        reset()
      }
      return false
    },
    fitRoom: () => {},
    easeToEnd: (s) => {
      ease = null
      const far = -s.clientHeight
      if (s.scrollTop < far) {
        deps.write(s, far)
      }
      const from = s.scrollTop
      ease = {
        kind: 'end',
        from,
        start: performance.now(),
        ms: scrollEaseMs(-from, s.clientHeight)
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
    placing: () => ease !== null,
    dropRoom: () => false,
    dispose: reset
  }
}
