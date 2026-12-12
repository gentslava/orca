import { useCallback, useContext, useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toggleNativeChatExpandedKey } from '../../messages/disclosure/native-chat-expanded-keys'
import {
  nativeChatHistoryTurnFold,
  nativeChatTurnFoldRow,
  type NativeChatTurnFoldHistory
} from '../../../../../../shared/native-chat/transcript/folding/native-chat-turn-fold'
import { NativeChatVisualOwnerContext } from '../../media/visuals/native-chat-visual-owner'
import {
  nativeChatMarkdownImageSources,
  nativeChatVisualMarkdownImageSources
} from '../../markdown/native-chat-markdown-image-sources'
import type { AgentSessionTurnRetryActivity } from '../../../../../../shared/agent-session/agent-session-wire'
import {
  nativeChatLiveLine,
  type NativeChatLiveLine
} from '../../../../../../shared/native-chat/transcript/row-content/native-chat-live-line'
import { isNativeChatRowInLiveWorkingTurn } from '../../../../../../shared/native-chat/transcript/turns/native-chat-live-turn-membership'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'
import type { NativeChatSideChatForkPoint } from '../../messages/actions/native-chat-side-chat-fork-point'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import { createNativeChatStreamedTranscript } from './native-chat-transcript-streamed-slots'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { useNativeChatWorkers } from '../../native-chat-workers-context'
import { useBotRequestFoldedMail } from '../../bot-request-folded-mail'
import { NativeChatToolRunWindowContext } from '../../tools/runs/native-chat-tool-run-window-context'
import {
  NativeChatBotAnswerContext,
  useNativeChatInBotChat
} from '../../messages/rows/native-chat-bot-answer-context'
import { useNativeChatAntigravityAuth } from '../../antigravity-auth/native-chat-antigravity-auth'
import { antigravityNoticeOffersAuthRecovery } from '../../antigravity-auth/NativeChatAntigravityAuthRecovery'
import { NativeChatInSubagentSheet } from '../../subagents/native-chat-subagent-sheet-context'
import { nativeChatUsageLimitNoticeDraws } from './native-chat-usage-limit-notice-row'
import { useNativeChatOrcaStopView } from '../../messages/notices/native-chat-orca-stop-context'
import { nativeChatTranscriptUsageLimitTurnItemId } from '../../usage/native-chat-usage-limit-dock-state'
import { useUsageLimitContinueClock } from '../../usage/use-usage-limit-continue-clock'
import {
  NO_LEAVING_TURNS,
  useNativeChatQuietTurnLeave
} from '../turns/use-native-chat-quiet-turn-leave'

/** Choose slots/activity together so reasoning shown by the activity line never also gets a transcript row. */

const ALWAYS_DRAW_USAGE_LIMIT = (): boolean => true

const NO_ROWS: readonly NativeChatMessage[] = []
export function useNativeChatTranscriptSlots({
  line,
  scopeKey,
  historyHead,
  structureMessages,
  agentName,
  usageLimitInTranscript = false,
  ...input
}: Omit<
  NativeChatTranscriptSlotsInput,
  | 'liveReasoningId'
  | 'expandedTurnKeys'
  | 'turnFold'
  | 'tailRowBelow'
  | 'workers'
  | 'usageLimitNoticeDraws'
> & {
  scopeKey: string
  historyHead?: string
  /** `messages` as of their last change other than a streaming reply's text, row for row. */
  structureMessages?: readonly NativeChatMessage[]
  agentName?: string
  usageLimitInTranscript?: boolean
  line: {
    tailRow: 'awaiting-input' | 'activity' | null
    thinking: boolean
    stopping?: boolean
    activityText?: string | null
    retry?: AgentSessionTurnRetryActivity | null
    waitingFor?: string | null
    delivering?: boolean
  }
}): {
  slots: NativeChatTranscriptSlot[]
  liveLine: NativeChatLiveLine | null
  botChat: boolean
  unfoldedForFind: boolean
  expandedTurnKeys: ReadonlySet<string>
  toggleExpandedTurn: (key: string) => void
  forkPoint: NativeChatSideChatForkPoint | null
} {
  const visualOwner = useContext(NativeChatVisualOwnerContext)
  const inSubagentSheet = useContext(NativeChatInSubagentSheet)
  const antigravityAuth = useNativeChatAntigravityAuth()
  const authDetection = antigravityAuth?.detection ?? null
  const authKeyAndAdc = antigravityAuth?.keyAndAdc ?? false
  const orcaStopView = useNativeChatOrcaStopView()
  const transcriptUsageLimitTurn = nativeChatTranscriptUsageLimitTurnItemId(orcaStopView)
  const hasStopView =
    orcaStopView.usageLimitCut !== undefined || orcaStopView.currentTurnItemId !== undefined
  const usageLimitCutTurnId = orcaStopView.usageLimitCut?.turnItemId
  const {
    usageLimitTurnItemId,
    currentTurnItemId,
    usageLimitContinueAt,
    usageLimitLimitedAccount
  } = orcaStopView
  const usageLimitContinueClockAt =
    usageLimitLimitedAccount === undefined && Number.isFinite(usageLimitContinueAt)
      ? usageLimitContinueAt
      : undefined
  const usageLimitContinueReady = useUsageLimitContinueClock(usageLimitContinueClockAt)
  // Subagent sheets have no dock card of their own, so keep their usage-limit rows visible.
  const usageLimitNoticeDraws = useMemo<((message: NativeChatMessage) => boolean) | undefined>(
    () =>
      inSubagentSheet || usageLimitInTranscript
        ? ALWAYS_DRAW_USAGE_LIMIT
        : nativeChatUsageLimitNoticeDraws(
            transcriptUsageLimitTurn,
            authDetection
              ? (block) =>
                  antigravityNoticeOffersAuthRecovery(
                    { detection: authDetection, keyAndAdc: authKeyAndAdc },
                    agentName,
                    block,
                    hasStopView
                      ? {
                          usageLimitCut:
                            usageLimitCutTurnId !== undefined
                              ? { turnItemId: usageLimitCutTurnId }
                              : null,
                          usageLimitTurnItemId,
                          currentTurnItemId,
                          usageLimitContinueAt,
                          usageLimitLimitedAccount
                        }
                      : undefined,
                    usageLimitContinueReady && usageLimitContinueClockAt !== undefined
                      ? usageLimitContinueClockAt
                      : undefined
                  )
              : undefined
          ),
    [
      inSubagentSheet,
      usageLimitInTranscript,
      transcriptUsageLimitTurn,
      authDetection,
      authKeyAndAdc,
      agentName,
      hasStopView,
      usageLimitCutTurnId,
      usageLimitTurnItemId,
      currentTurnItemId,
      usageLimitContinueAt,
      usageLimitLimitedAccount,
      usageLimitContinueReady,
      usageLimitContinueClockAt
    ]
  )
  const workers = useNativeChatWorkers()
  const botChat = useNativeChatInBotChat()
  const botAnswers = useContext(NativeChatBotAnswerContext) || botChat
  const { findActive } = useContext(NativeChatToolRunWindowContext)
  const unfoldedForFind = useDeferredValue(botChat && findActive, false)
  const imageSources = visualOwner
    ? nativeChatVisualMarkdownImageSources
    : nativeChatMarkdownImageSources
  const {
    messages,
    unresolvedRowIds,
    typography,
    turnKeys,
    liveTurnKey,
    receipts,
    turnStatuses,
    turnDiffs,
    openedPullRequests,
    isWorking,
    lifecycleWorking,
    subagentHeads,
    forkOffer,
    timedRows
  } = input
  const [expandedTurnKeys, setExpandedTurnKeys] = useState<ReadonlySet<string>>(new Set())
  const structureRows = structureMessages?.length === messages.length ? structureMessages : messages
  const committedFold = useRef<NativeChatTurnFoldHistory | null>(null)
  const historyFold = useMemo(
    () =>
      nativeChatHistoryTurnFold(committedFold.current, {
        scope: scopeKey,
        historyHead,
        messages: structureRows,
        rows: structureRows.map((message, index) =>
          nativeChatTurnFoldRow(message, turnKeys[index], receipts.get(message.id), botAnswers)
        ),
        settledTurnKeys: new Set(
          Object.entries(turnStatuses.completedByTurn).flatMap(([key, status]) =>
            status.workedSeconds != null ? [key] : []
          )
        ),
        expandedTurnKeys,
        botAnswers
      }),
    [scopeKey, historyHead, structureRows, turnKeys, receipts, turnStatuses, expandedTurnKeys, botAnswers]
  )
  useLayoutEffect(() => {
    committedFold.current = historyFold
  }, [historyFold])
  const toggleExpandedTurn = useCallback(
    (key: string) =>
      setExpandedTurnKeys(toggleNativeChatExpandedKey(historyFold.expandedTurnKeys, key)),
    [historyFold.expandedTurnKeys]
  )
  const {
    tailRow,
    thinking,
    stopping = false,
    activityText,
    retry = null,
    waitingFor,
    delivering
  } = line
  const draws = tailRow === 'activity'
  const working = isWorking || lifecycleWorking
  // Which rows are in the live turn is structure: found once per save, not per streamed frame.
  const foldedRequestMail = useBotRequestFoldedMail(botChat ? structureRows : undefined)
  const liveTurnHasRows = useMemo(
    () =>
      structureRows.some((message, index) =>
        isNativeChatRowInLiveWorkingTurn(
          turnKeys[index],
          liveTurnKey,
          working,
          unresolvedRowIds?.has(message.id)
        )
      ),
    [structureRows, turnKeys, liveTurnKey, working, unresolvedRowIds]
  )
  // Only depend on live messages when the activity line actually discloses live reasoning, so prose streaming frames keep liveLine referentially stable.
  const liveReasoningMessages =
    draws && thinking && !stopping && retry === null && liveTurnHasRows ? messages : NO_ROWS
  const liveLine = useMemo(
    () =>
      nativeChatLiveLine({
        draws: tailRow === 'activity',
        thinking,
        stopping,
        activityText,
        retry,
        waitingFor,
        delivering,
        messages: liveReasoningMessages,
        inLiveWorkingTurn: (index) =>
          isNativeChatRowInLiveWorkingTurn(
            turnKeys[index],
            liveTurnKey,
            working,
            unresolvedRowIds?.has(liveReasoningMessages[index]!.id)
          )
      }),
    [
      activityText,
      retry,
      waitingFor,
      delivering,
      draws,
      liveReasoningMessages,
      liveTurnKey,
      stopping,
      thinking,
      turnKeys,
      unresolvedRowIds,
      working
    ]
  )
  const liveReasoningId = liveLine?.reasoning?.message.id ?? null
  const [leavingTurnKeys, setLeavingTurnKeys] = useState(NO_LEAVING_TURNS)
  // Built from the saved rows, so a live window that only grows a reply rebuilds no structure.
  const buildInput = useMemo(
    () => ({
      imageSources,
      unresolvedRowIds,
      typography,
      turnKeys,
      liveTurnKey,
      receipts,
      turnStatuses,
      turnDiffs,
      openedPullRequests,
      expandedTurnKeys: historyFold.expandedTurnKeys,
      turnFold: historyFold,
      isWorking,
      lifecycleWorking,
      subagentHeads,
      liveReasoningId,
      forkOffer,
      workers,
      leavingTurnKeys,
      botAnswers,
      botChat,
      usageLimitNoticeDraws,
      unfoldBotUpdates: unfoldedForFind,
      inSubagentSheet,
      foldedRequestMail,
      timedRows: botChat ? timedRows : undefined
    }),
    [
      botAnswers,
      botChat,
      unfoldedForFind,
      inSubagentSheet,
      foldedRequestMail,
      timedRows,
      historyFold,
      leavingTurnKeys,
      usageLimitNoticeDraws,
      workers,
      imageSources,
      forkOffer,
      isWorking,
      lifecycleWorking,
      liveReasoningId,
      liveTurnKey,
      openedPullRequests,
      receipts,
      subagentHeads,
      turnDiffs,
      turnKeys,
      turnStatuses,
      typography,
      unresolvedRowIds
    ]
  )
  const [streamedTranscript] = useState(createNativeChatStreamedTranscript)
  const { slots, forkPoint, quietTurnKeys } = useMemo(
    () => streamedTranscript(buildInput, structureRows, messages),
    [streamedTranscript, buildInput, structureRows, messages]
  )
  useNativeChatQuietTurnLeave({
    quietTurnKeys,
    liveTurnKey,
    working: isWorking || lifecycleWorking,
    leaving: leavingTurnKeys,
    setLeaving: setLeavingTurnKeys
  })
  return {
    slots,
    forkPoint,
    liveLine,
    botChat,
    unfoldedForFind
    expandedTurnKeys: historyFold.expandedTurnKeys,
    toggleExpandedTurn
  }
}
