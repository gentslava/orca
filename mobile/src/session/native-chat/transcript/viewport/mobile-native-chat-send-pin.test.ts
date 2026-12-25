// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import type { NativeChatMessage } from '../../../../../../src/shared/native-chat/native-chat-types'
import { mobileNativeChatRowId } from './mobile-native-chat-reading-place'
import { createMobileNativeChatSendPin } from './mobile-native-chat-send-pin'

vi.mock('react-native', () => ({ Easing: { bezier: () => (t: number) => t } }))
vi.mock('../../../../platform/accessibility/use-reduced-motion.web', () => ({
  readReduceMotion: () => true
}))

let box: HTMLElement
beforeEach(() => {
  document.body.innerHTML = '<div><div id="rows"></div></div>'
  box = document.getElementById('rows')!
})

function mount() {
  let keys: string[] = []
  const onPinned = vi.fn()
  const scroller = {
    scrollTop: 0,
    scrollHeight: 800,
    clientHeight: 600,
    getBoundingClientRect: () => ({ top: 0, bottom: 600 })
  }
  const pin = createMobileNativeChatSendPin({
    rowBox: () => box,
    scroller: () => scroller,
    latest: () => ({
      rows: keys.map((id): NativeChatMessage => ({
        id,
        role: 'user',
        blocks: [],
        timestamp: null,
        source: 'transcript'
      })),
      keys,
      first: 0,
      rowKeys: { scope: 'chat', current: (key) => (keys.includes(key) ? key : undefined) }
    }),
    write: (s, to) => {
      s.scrollTop = to
    },
    resting: () => true,
    turnLive: () => true,
    onPinned,
    onSettled: () => {},
    anchorWindow: () => {}
  })
  const draw = (next: string[]) => {
    keys = next
    box.replaceChildren(
      ...next.map((key, at) => {
        const row = document.createElement('div')
        row.getBoundingClientRect = () => new DOMRect(0, at * 100, 300, 100)
        row.setAttribute('data-testid', mobileNativeChatRowId(key))
        return row
      })
    )
    return pin.layout(scroller)
  }
  return { pin, scroller, draw, onPinned }
}

it('never adds a bottom minHeight cushion or pins sent messages', () => {
  const { pin, scroller, draw, onPinned } = mount()
  draw(['first'])
  pin.expect()
  expect(draw(['first', 'second-echo'])).toBe(false)
  expect(box.parentElement!.style.minHeight).toBe('')
  expect(onPinned).not.toHaveBeenCalled()
  expect(pin.dropRoom(scroller)).toBe(false)
})

it('still eases to the end when jumping back from scrolled-up history', () => {
  const { pin, scroller } = mount()
  scroller.scrollTop = -1200
  pin.easeToEnd(scroller)
  expect(Math.abs(scroller.scrollTop)).toBe(0)
  expect(pin.easing()).toBe(false)
})
