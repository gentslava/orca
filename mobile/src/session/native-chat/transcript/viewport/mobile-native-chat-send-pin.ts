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

export type MobileNativeChatSendPin<
  S extends MobileNativeChatPinScroller = MobileNativeChatPinScroller
> = {
  /** Before a send: the next newer user row the list draws is the one sent. */
  expect: () => void
  /** The send failed: no row is coming. */
  forget: () => void
  /** The send was answered: cushion pinning is disabled in this fork, so nothing is dropped. */
  answered: (messageId?: string) => boolean
  /** Each layout before paint; true while an ease owns the scroll, so the place keeper stands aside. */
  layout: (s: S) => boolean
  /** Cushion sizing is disabled in this fork. */
  fitRoom: (s: S) => void
  /** The reader asked for the latest. */
  easeToEnd: (s: S) => void
  /** Reader input stops any ease where it is; returns which glide was stopped, if any. */
  interrupt: () => 'row' | 'end' | null
  /** Cushion pinning is disabled in this fork, so no sent row holds empty room below it. */
  pinnedRow: () => string | null
  /** An ease is moving the scroll, so its offsets are not the reader's distance from the end. */
  easing: () => boolean
  /** True while an end-ease is running so layout reads stay consistent. */
  placing: () => boolean
  /** Cushion room is never allocated in this fork. */
  dropRoom: (s: S) => boolean
  dispose: () => void
}

/** What the composer covers of the view: the scroller runs on under it by its own padding. */
export const underComposer = (s: MobileNativeChatPinScroller): number =>
  s instanceof HTMLElement ? Number.parseFloat(s.style.paddingBottom) || 0 : 0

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

/** Keeps sent messages naturally bottom-anchored without adding a full-viewport bottom cushion. */
export function createMobileNativeChatSendPin<S extends MobileNativeChatPinScroller>(deps: {
  rowBox: () => Box | null
  scroller: () => S | null
  latest: () => CommittedChatRows
  write: (s: S, to: number) => void
  resting: () => boolean
  /** The sent turn still runs; unused while cushion pinning is disabled. */
  turnLive: () => boolean
  onPinned: () => void
  /** The pin's ease finished; unused while cushion pinning is disabled. */
  onSettled: (s: S) => void
  /** The sent row left the chat and its room went with it; unused while cushion pinning is disabled. */
  onGone: (fromEnd: number) => void
  /** Hold the window's first row; unused while cushion pinning is disabled. */
  anchorWindow: () => void
}): MobileNativeChatSendPin<S> {
  let ease: Ease | null = null
  let frame: number | null = null

  const stopFrames = (): void => {
    if (frame !== null) {
      cancelAnimationFrame(frame)
      frame = null
    }
  }
  const endEase = (): void => {
    ease = null
    stopFrames()
  }

  const step = (s: S): void => {
    if (!ease) {
      return
    }
    ease = rebaseEndEase(ease, s)
    const p = ease.ms <= 0 ? 1 : Math.min(1, (performance.now() - ease.start) / ease.ms)
    const at = scrollEase(p)
    deps.write(s, ease.from * (1 - at))
    if (p >= 1) {
      endEase()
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

  return {
    expect: () => {},
    forget: () => {},
    answered: () => false,
    layout: (s) => {
      step(s)
      return false
    },
    fitRoom: () => {},
    easeToEnd: (s) => {
      endEase()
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
      const stopped = ease?.kind ?? null
      if (ease) {
        endEase()
      }
      return stopped
    },
    pinnedRow: () => null,
    easing: () => ease !== null,
    placing: () => ease !== null,
    dropRoom: () => false,
    dispose: endEase
  }
}
