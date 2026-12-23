import type { NativeChatTranscriptSlot } from '../../conversation/slots/native-chat-transcript-slots'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatRowTypography } from './native-chat-row-height-estimate'
import type { VirtualItem } from '@tanstack/react-virtual'
import type { ScrollGeometry } from '../scroll/native-chat-autoscroll'
import type { NativeChatAlignEdge } from './use-native-chat-viewport-align'

/** What the transcript's virtual window gives its rows, scroll owner and Find. */
export type NativeChatTranscriptWindow = {
  newKeys: readonly string[] | null
  virtualItems: VirtualItem[]
  totalSize: number
  scrollMargin: number
  sizerRef: (node: HTMLDivElement | null) => void
  measureRow: React.RefCallback<HTMLDivElement>
  /** Scroll so this element's top meets the top of the viewport. */
  alignToViewportTop: (element: HTMLElement, edge?: NativeChatAlignEdge, inset?: number) => void
  /** Whether a jump is still settling as its target row is measured. */
  isAlignPending: () => boolean
  /** A reader gesture releases the jump's target. */
  cancelAlign: () => void
  releaseEndPin: () => void
  /** Pin through the virtualizer’s scroll owner to avoid competing writes; its last-row end includes trailing chrome. */
  scrollToEnd: () => void
  /** Restore a detached reader offset through the virtualizer's scroll owner. */
  restoreScrollOffset: (offset: number) => void
  markProgrammaticScroll: (offset: number) => void
  /** True when this scroll event is the echo of a registered application write. */
  consumeProgrammaticScroll: (event: Event) => boolean
  /** Latest geometry written by the virtualizer's scroll adapter before its scroll event arrives. */
  takePendingApplicationGeometry: () => ScrollGeometry | null
  /** Rebase a pending end reconcile while the reader takes over this frame. */
  reconcileReaderScroll: (isTakingOver: boolean) => void
  /** Put the reader back on a message after Find folds or unfolds the transcript. */
  restoreFindAnchor: (messageId: string, offset: number) => void
  unfoldedForFind: boolean
}

export type NativeChatTranscriptWindowInput = {
  scrollRef: React.RefObject<HTMLDivElement | null>
  slots: readonly NativeChatTranscriptSlot[]
  messages?: readonly NativeChatMessage[]
  isVisible: boolean
  /** Slot the transcript was asked to reveal, or -1. */
  revealIndex: number
  /** Slot drawing the "New" marker, or -1. */
  newRowsMarkerIndex?: number
  unfoldedForFind?: boolean
  /** Chat text scale; gap scales with the text size. */
  typography?: NativeChatRowTypography
  /** Identifies the chat/transcript shown; changing it swaps kept heights and resets measurements. */
  transcriptKey?: string
}
