// Derive settled-turn answers from the last assistant prose or system failure, plus prose before a steer, Stop-hook send-back, question or another reply, and a words reply right before an advisor card; the journal has no answer marker.
// Earlier work/recovered errors fold behind that answer, while failed turns end visibly on their error.
// Failed hooks never fail the turn: those that end it stay visible below the answer, earlier ones fold as work.

import { AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION } from '../../../agent-session/conversation-context/agent-session-compaction'
import { AGENT_SESSION_HOOK_SENT_BACK_PRESENTATION } from '../../../agent-session/journal/agent-session-hook-outcome'
import { AGENT_SESSION_GOAL_CHECK_PRESENTATION } from '../../../agent-session/thread-goals/agent-session-goal-check-display'
import { NATIVE_CHAT_GOAL_CHECK_SUMMARY } from '../turns/native-chat-thread-goal-rows'
import { AGENT_SESSION_ORCA_STOP_PRESENTATION } from '../../../agent-session/lifecycle/stopping/agent-session-orca-stop'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../../agent-session/journal/agent-session-turn-notice'
import { isAgentSessionReplyBoundaryBlock } from '../../../agent-session/journal/agent-session-reply-boundary'
import { isQuietBotResult } from '../../../bot-quiet-result'
import { NATIVE_CHAT_ADVISOR_PRESENTATION } from '../notices/native-chat-notice'
import {
  deriveNativeChatRowContent,
  nativeChatRowRendersContent
} from '../row-content/native-chat-row-content'
import { isStoppedBeforeStartBlock } from '../pending-sends/native-chat-stopped-before-start'
import { nativeChatRowRendersProse } from './native-chat-trailing-run'
import { isGeneratedImageOperation, isImageOperation } from '../images/native-chat-generated-image'
import { hasNativeChatAskCall } from '../../input/questions/native-chat-ask-row'
import type { NativeChatResolvedPrompt } from '../../input/questions/native-chat-resolution-receipt'
import {
  isBackgroundTaskBlock,
  isToolCallBlock,
  isSubagentGroupBlock,
  type NativeChatBlock,
  type NativeChatMessage,
  type NativeChatRole
} from '../../native-chat-types'
import { isNativeChatOrcaCard } from '../../native-chat-orca-card'

/** Each surface supplies its own row-content results so folding sees exactly the prose it renders. */
export type NativeChatTurnFoldRow = {
  goalCheckAnswer?: boolean
  /** The turn this row belongs to; undefined before the first user message. */
  turnKey: string | undefined
  role: NativeChatRole
  /** Whether the row draws prose — the only thing that can be an answer. */
  rendersProse: boolean
  /** Invisible rows cannot justify a disclosure: they hide nothing. */
  draws: boolean
  /** Spawn/task rows outlive their turn and may be the only outcome report; never fold them. */
  outlivesTurn: boolean
  /** System failures compete as final answers so failed turns end on visible errors. */
  reportsFailure: boolean
  /** Plans and turn notices remain visible independently of the agent's answer. */
  explainsTurn: boolean
  /** A person's steer or a Stop hook's send-back interrupts the turn, so the prose before this row is an answer too. */
  endsAnswer: boolean
  /** An advisor card can land mid-run, so it marks only a reply drawn right before it that no work followed. */
  endsWordsReply: boolean
  /** The row puts a question to the person, who answers from the words that led up to it. */
  asks: boolean
  /** How an agent's spoken reply ends; a row draws its tool calls after its words, so `work` means work followed them. */
  replyEnd: 'words' | 'work' | undefined
  botReply?: NativeChatMessage
  quietMarker?: boolean
  /** A hook failed; it reports on the turn without ending it. */
  failedHook: boolean
}

const rowFacts = new WeakMap<NativeChatMessage, NativeChatTurnFoldRow>()

/** Hosts store a failed hook as a red row carrying the hook's frame; the turn itself completed. */
function isFailedHookBlock(block: NativeChatBlock): boolean {
  const frame = block.type === 'text' && block.tone === 'error' ? block.providerFrame : undefined
  return (
    (frame?.provider === 'codex' && frame.kind === 'notification:hook/completed') ||
    (frame?.provider === 'claude' && frame.kind === 'message:system:hook_response')
  )
}

function reportsOnFinishedReply(block: NativeChatBlock): boolean {
  return block.type === 'text' && block.failure?.kind === 'permissionCheckUnavailable'
}

/** How the fold reads a transcript row, with the same derivation the row renders from. */
export function nativeChatTurnFoldRow(
  message: NativeChatMessage,
  turnKey: string | undefined,
  receipt: NativeChatResolvedPrompt | undefined,
  botAnswer = false
): NativeChatTurnFoldRow {
  let facts = rowFacts.get(message)
  if (!facts) {
    facts = deriveTurnFoldRow(message, undefined, false)
    rowFacts.set(message, facts)
  }
  const botReply = botAnswer && facts.replyEnd !== undefined ? message : undefined
  const quietMarker =
    botReply !== undefined &&
    (facts.quietMarker ??= isQuietBotResult(deriveNativeChatRowContent(message.blocks).markdown))
  return {
    ...facts,
    turnKey,
    botReply,
    quietMarker,
    draws: receipt !== undefined || facts.draws,
    asks: receipt?.kind === 'question' || facts.asks
  }
}

function deriveTurnFoldRow(
  message: NativeChatMessage,
  turnKey: string | undefined,
  hasReceipt: boolean
): NativeChatTurnFoldRow {
  const content = deriveNativeChatRowContent(message.blocks)
  const facts = {
    goalCheckAnswer: message.goalCheckAnswer === true,
    turnKey,
    role: message.role,
    rendersProse: nativeChatRowRendersProse(message) && !message.blocks.some(isImageOperation),
    draws:
      hasReceipt || isNativeChatOrcaCard(message) || nativeChatRowRendersContent(message.blocks),
    // Use raw roster blocks: empty rosters render no block, making their plain-text twin the sole spawn record.
    outlivesTurn:
      isNativeChatOrcaCard(message) ||
      message.blocks.some(
        (block) =>
          isSubagentGroupBlock(block) ||
          isBackgroundTaskBlock(block) ||
          isStoppedBeforeStartBlock(block) ||
          (isToolCallBlock(block) && block.mcpApp !== undefined)
      ),
    // A row about Orca's own stop is stored red for clients that predate it; it reports no failure.
    reportsFailure: message.blocks.some(
      (block) =>
        block.type === 'text' &&
        (block.tone === 'error' || block.failure?.kind === 'usageLimitReached') &&
        block.presentation !== AGENT_SESSION_ORCA_STOP_PRESENTATION &&
        !reportsOnFinishedReply(block) &&
        !isFailedHookBlock(block)
    ),
    explainsTurn:
      message.blocks.some(
        (block) =>
          block.type === 'text' &&
          (block.presentation === 'plan-document' ||
            block.presentation === 'compaction' ||
            block.presentation === AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION ||
            block.presentation === AGENT_SESSION_ORCA_STOP_PRESENTATION ||
            block.presentation === AGENT_SESSION_TURN_NOTICE_PRESENTATION ||
            block.presentation === AGENT_SESSION_HOOK_SENT_BACK_PRESENTATION ||
            block.presentation === AGENT_SESSION_GOAL_CHECK_PRESENTATION ||
            block.presentation === NATIVE_CHAT_GOAL_CHECK_SUMMARY ||
            reportsOnFinishedReply(block))
      ) ||
      (message.blocks.some(isGeneratedImageOperation) &&
        message.blocks.some((block) => block.type === 'image-ref')),
    // Another agent's message and an orphaned tool result are work inside the turn, not a person's boundary.
    endsAnswer:
      (message.role === 'user' && message.from === undefined && content.tools.length === 0) ||
      message.blocks.some(
        (block) =>
          isAgentSessionReplyBoundaryBlock(block) ||
          (block.type === 'text' &&
            (block.presentation === AGENT_SESSION_HOOK_SENT_BACK_PRESENTATION ||
              block.presentation === AGENT_SESSION_GOAL_CHECK_PRESENTATION))
      ),
    endsWordsReply: message.blocks.some(
      (block) => block.type === 'text' && block.presentation === NATIVE_CHAT_ADVISOR_PRESENTATION
    ),
    failedHook: message.blocks.some(isFailedHookBlock),
    asks: hasNativeChatAskCall(message.blocks)
  }
  const speaks =
    message.role === 'assistant' &&
    facts.rendersProse &&
    content.hasText &&
    !facts.outlivesTurn &&
    !facts.explainsTurn
  return { ...facts, replyEnd: speaks ? (content.tools.length > 0 ? 'work' : 'words') : undefined }
}
