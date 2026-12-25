// @vitest-environment happy-dom
import { createElement, type ReactElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ScrollViewProps } from 'react-native'
import type { NativeChatMessage } from '../../../../../../src/shared/native-chat/native-chat-types'
import {
  mobileNativeChatRowBoxProps,
  mobileNativeChatRowId
} from './mobile-native-chat-reading-place'
import { forgetMobileNativeChatPlace } from './use-mobile-native-chat-place-keeper'
import {
  createPageListScrollEvent,
  extractPageListLayout,
  makeChatTestMessage,
  PageListTestHarness,
  type FakePageListScroller
} from './mobile-native-chat-page-list-test-fake'
import type { MobileNativeChatTailFollow } from './use-mobile-native-chat-tail-follow'

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  Easing: { bezier: () => (t: number) => t }
}))

const VIEW = 200
const ROW_BOX_ATTR = Object.keys(mobileNativeChatRowBoxProps)[0]!
let activeScroller: FakePageListScroller | null = null
let latestTail: MobileNativeChatTailFollow | null = null
let renderer: ReactTestRenderer | null = null
let latestOnScroll: ScrollViewProps['onScroll']
let onDrawn: ((drawnIds: string[]) => void) | null = null
const scopes = new Set<string>()

vi.mock('./MobileNativeChatPageScroll', () => ({
  MobileNativeChatPageScroll: ({
    ref,
    onScroll,
    children
  }: ScrollViewProps & { ref?: React.Ref<{ getScrollableNode: () => unknown }> }) => {
    latestOnScroll = onScroll
    onDrawn?.(extractPageListLayout(children).drawnIds)
    const handle = { getScrollableNode: () => activeScroller, getInnerViewNode: () => null }
    if (typeof ref === 'function') {
      ref(handle)
    } else if (ref && 'current' in ref) {
      ref.current = handle
    }
    return createElement('ScrollView', null, children)
  }
}))

function createDomSendPinScroller(headerHeight = 0) {
  const content = document.createElement('div')
  const rowBox = document.createElement('div')
  rowBox.setAttribute(ROW_BOX_ATTR, '')
  content.appendChild(rowBox)
  document.body.appendChild(content)

  const listeners = new Map<string, Set<(event: Event) => void>>()
  let keys: string[] = []
  let prefix: number[] = [0]
  let scrollTopValue = 0

  const drawnHeight = () => prefix.at(-1) ?? 0
  const totalHeight = () =>
    Math.max(VIEW, headerHeight + drawnHeight(), Number.parseFloat(content.style.minHeight) || 0)
  const viewTop = () => totalHeight() - VIEW + scrollTopValue

  content.getBoundingClientRect = () => new DOMRect(0, -viewTop(), 320, totalHeight())
  rowBox.getBoundingClientRect = () => new DOMRect(0, headerHeight - viewTop(), 320, drawnHeight())

  const setRows = (nextKeys: readonly string[], nextHeights: readonly number[]) => {
    keys = [...nextKeys]
    prefix = [0]
    for (let i = 0; i < nextHeights.length; i += 1) {
      prefix.push(prefix[i]! + nextHeights[i]!)
    }
    rowBox.replaceChildren(
      ...keys.map((key, at) => {
        const el = document.createElement('div')
        el.setAttribute('data-testid', mobileNativeChatRowId(key))
        el.getBoundingClientRect = () =>
          new DOMRect(0, headerHeight + prefix[at]! - viewTop(), 320, nextHeights[at]!)
        return el
      })
    )
  }

  const scroller: FakePageListScroller = {
    get scrollTop() {
      return scrollTopValue
    },
    set scrollTop(value: number) {
      scrollTopValue = value
      scroller.writes.push(value)
    },
    clientHeight: VIEW,
    get scrollHeight() {
      return totalHeight()
    },
    getBoundingClientRect: () => ({ top: 0, bottom: VIEW }),
    getAttribute: () => null,
    querySelectorAll: () => [],
    querySelector: (selector: string) => (selector === `[${ROW_BOX_ATTR}]` ? rowBox : null),
    addEventListener: (type, listener) => {
      const set = listeners.get(type) ?? new Set<(event: Event) => void>()
      set.add(listener)
      listeners.set(type, set)
    },
    removeEventListener: (type, listener) => {
      listeners.get(type)?.delete(listener)
    },
    dispatch: (type, init = {}) => {
      const event = Object.assign(new Event(type), init)
      for (const listener of Array.from(listeners.get(type) ?? [])) {
        listener(event)
      }
    },
    writes: [],
    triggerScroll: () => {},
    setHeights: (next, nextKeys) => setRows(nextKeys, next),
    syncLayout: () => {}
  }

  return {
    scroller,
    content,
    rowBox,
    setRows,
    cleanup: () => content.remove()
  }
}

const makeUserMessage = (id: string, text = id): NativeChatMessage => ({
  ...makeChatTestMessage(id, text),
  role: 'user'
})

const createRowBoxNodeMock =
  (rowBox: HTMLDivElement) =>
  (el: ReactElement): HTMLDivElement | null =>
    el.type === 'div' &&
    typeof el.props === 'object' &&
    el.props !== null &&
    ROW_BOX_ATTR in el.props
      ? rowBox
      : null

// A sent row is drawn as an echo until its saved message takes a new key.
const savedKey = (key: string) => key.replace('-echo', '')

function Harness({
  scope,
  rows,
  turnLive
}: {
  scope: string
  rows: readonly NativeChatMessage[]
  turnLive?: boolean
}) {
  return (
    <PageListTestHarness
      scope={scope}
      rows={rows}
      turnLive={turnLive}
      currentKey={savedKey}
      onTail={(tail) => {
        latestTail = tail
      }}
    />
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-02T12:00:00Z'))
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
    Number(setTimeout(() => cb(performance.now()), 16))
  )
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
})

afterEach(() => {
  act(() => renderer?.unmount())
  renderer = null
  onDrawn = null
  activeScroller = null
  latestTail = null
  for (const scope of scopes) {
    forgetMobileNativeChatPlace(scope)
  }
  scopes.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('stays bottom-anchored without adding a minHeight cushion when sending a message', async () => {
  const scope = 'send-bottom-anchored-no-cushion'
  scopes.add(scope)
  const dom = createDomSendPinScroller(120)
  activeScroller = dom.scroller
  const nodeMock = createRowBoxNodeMock(dom.rowBox)

  try {
    act(() => {
      renderer = create(<Harness scope={scope} rows={[]} turnLive={false} />, {
        createNodeMock: nodeMock
      })
    })
    const userRow = makeUserMessage('u1', 'first message')
    const replyV1 = makeChatTestMessage('a1', 'reply v1')

    let sendDone: Promise<boolean> | undefined
    act(() => {
      sendDone = latestTail?.sendWithPin(async () => true)
      dom.setRows(['u1'], [60])
      renderer!.update(<Harness scope={scope} rows={[userRow]} turnLive />)
    })
    await act(async () => {
      await sendDone
    })

    expect(dom.content.style.minHeight).toBe('')
    expect(Math.abs(dom.scroller.scrollTop)).toBe(0)
    expect(latestTail?.pageListProps.isFollowing()).toBe(true)

    // Reply grows past the viewport while staying bottom-anchored and following.
    act(() => {
      dom.setRows(['u1', 'a1'], [60, 260])
      renderer!.update(<Harness scope={scope} rows={[userRow, replyV1]} turnLive />)
      vi.advanceTimersByTime(500)
    })
    expect(dom.content.style.minHeight).toBe('')
    expect(Math.abs(dom.scroller.scrollTop)).toBe(0)
    expect(latestTail?.pageListProps.isFollowing()).toBe(true)
  } finally {
    dom.cleanup()
  }
})

it('supports interruptible easeToEnd when jumping back to tail from scrolled history', () => {
  const scope = 'ease-to-end-interruptible'
  scopes.add(scope)
  const dom = createDomSendPinScroller(0)
  activeScroller = dom.scroller
  const nodeMock = createRowBoxNodeMock(dom.rowBox)

  try {
    const existingRows = [
      makeChatTestMessage('s0'),
      makeChatTestMessage('s1'),
      makeChatTestMessage('s2'),
      makeChatTestMessage('s3')
    ]
    act(() => {
      dom.setRows(['s0', 's1', 's2', 's3'], [150, 150, 150, 150])
      renderer = create(<Harness scope={scope} rows={existingRows} turnLive={false} />, {
        createNodeMock: nodeMock
      })
    })

    act(() => {
      dom.scroller.scrollTop = -300
      latestTail?.jumpToTail()
      vi.advanceTimersByTime(80)
    })
    expect(dom.scroller.scrollTop).toBeLessThan(0)

    // Tap stops the easeToEnd glide in place and reconciles follow state.
    const stoppedAt = dom.scroller.scrollTop
    act(() => {
      dom.scroller.dispatch('pointerdown', { pointerType: 'touch', pointerId: 1 })
      vi.advanceTimersByTime(500)
    })
    expect(dom.scroller.scrollTop).toBeCloseTo(stoppedAt, 1)
    expect(latestTail?.pageListProps.isFollowing()).toBe(false)
  } finally {
    dom.cleanup()
  }
})

/** A live turn pinned under tall history, with more folded tool rows than a jump to the end draws. */
async function pinLongTurn(scope: string) {
  scopes.add(scope)
  const dom = createDomSendPinScroller()
  activeScroller = dom.scroller
  const heights: Record<string, number> = { h: 300, u: 20, t: 0 }
  const heightOf = (id: string) => heights[id[0]!]!
  let drawn: string[] = []
  onDrawn = (ids) => {
    drawn = ids
    dom.setRows(ids, ids.map(heightOf))
  }
  const history = Array.from({ length: 20 }, (_, i) => makeChatTestMessage(`h${i}`))
  const tools = Array.from({ length: 40 }, (_, i) => makeChatTestMessage(`t${i}`))
  const turn = [...history, makeUserMessage('u1'), ...tools]
  const show = (rows: readonly NativeChatMessage[]) =>
    act(() => {
      renderer!.update(<Harness scope={scope} rows={rows} turnLive />)
      vi.advanceTimersByTime(500)
    })
  act(() => {
    renderer = create(<Harness scope={scope} rows={history} turnLive={false} />, {
      createNodeMock: createRowBoxNodeMock(dom.rowBox)
    })
  })
  let sent: Promise<boolean> | undefined
  act(() => {
    sent = latestTail?.sendWithPin(async () => true)
  })
  show([...history, makeUserMessage('u1-echo')])
  await act(async () => {
    await sent
  })
  show(turn)
  expect(dom.rowTop('u1')).toBeCloseTo(0, 1)
  return {
    dom,
    drawn: () => drawn,
    drawnHeight: () => drawn.reduce((sum, id) => sum + heightOf(id), 0)
  }
}

it('keeps a pinned message in view when a queued send jumps to the end of its long turn', async () => {
  const { dom, drawn } = await pinLongTurn('queued-send-in-long-pinned-turn')
  try {
    await act(async () => {
      await latestTail?.sendWithPin(async () => true)
      vi.advanceTimersByTime(500)
    })
    expect(drawn()).toContain('u1')
    expect(dom.rowTop('u1')).toBeCloseTo(0, 1)
  } finally {
    dom.cleanup()
  }
})

it('shows the newest rows when a jump from far above a long pinned turn leaves its message undrawn', async () => {
  const { dom, drawn, drawnHeight } = await pinLongTurn('jump-from-far-above-long-pinned-turn')
  try {
    act(() => {
      latestTail?.beginUserScroll()
      dom.scroller.scrollTop = -4000
      latestOnScroll?.(createPageListScrollEvent(0, dom.scroller.scrollHeight, VIEW))
      vi.advanceTimersByTime(500)
    })
    expect(drawn()).not.toContain('u1')
    act(() => {
      latestTail?.jumpToTail()
      vi.advanceTimersByTime(500)
    })
    expect(dom.scroller.scrollTop).toBeCloseTo(0, 1)
    expect(dom.scroller.scrollHeight).toBe(drawnHeight())
  } finally {
    dom.cleanup()
  }
})
