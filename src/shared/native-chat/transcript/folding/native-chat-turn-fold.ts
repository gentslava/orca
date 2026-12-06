import { nativeChatReportBeforeMarker } from '../turns/native-chat-quiet-turns'
import type { NativeChatTurnFoldRow } from './native-chat-turn-fold-row'
export { nativeChatTurnFoldRow, type NativeChatTurnFoldRow } from './native-chat-turn-fold-row'
import type { NativeChatMessage } from '../../native-chat-types'

export type NativeChatTurnFold = {
  /** Rows a folded turn must not draw, by index. */
  foldedRows: ReadonlySet<number>
  /** Offer disclosure only for turns that actually hide rows. */
  foldableTurnKeys: ReadonlySet<string>
}

export const NATIVE_CHAT_EMPTY_TURN_FOLD: NativeChatTurnFold = {
  foldedRows: new Set(),
  foldableTurnKeys: new Set()
}

function reportBeforeMarker(
  rows: readonly NativeChatTurnFoldRow[],
  beforeMarker: ReadonlyMap<number, number>,
  index: number
): number | undefined {
  const marker = rows[index]
  if (!marker?.quietMarker || !marker.botReply) {
    return undefined
  }
  const newestFirst = [marker.botReply]
  for (let prior = beforeMarker.get(index); prior !== undefined; prior = beforeMarker.get(prior)) {
    const row = rows[prior]
    if (!row?.botReply) {
      break
    }
    newestFirst.push(row.botReply)
    if (!row.quietMarker) {
      return row.replyEnd === 'work' && nativeChatReportBeforeMarker(newestFirst) === 'teardown'
        ? prior
        : undefined
    }
  }
  return undefined
}

/** Last assistant prose/system failure per turn, before each steer or send-back, leading into each question, and before another reply; no answer means fold all work. */
export function nativeChatTurnAnswerRows(
  rows: readonly NativeChatTurnFoldRow[]
): ReadonlySet<number> {
  const answers = new Set<number>()
  const latest = new Map<string, number>()
  const previousDrawn = new Map<string, number>()
  const lastThought = new Map<string, number>()
  const beforeMarker = new Map<number, number>()
  const retainReply = (index: number) => {
    answers.add(index)
    const report = reportBeforeMarker(rows, beforeMarker, index)
    if (report !== undefined) {
      answers.add(report)
    }
  }
  // Later piece -> earlier piece of one reply split by thinking; the pieces show or fold together.
  const splitFrom = new Map<number, number>()
  for (const [index, row] of rows.entries()) {
    if (row.goalCheckAnswer) {
      answers.add(index)
    }
    if (row.turnKey === undefined) {
      continue
    }
    const answer = latest.get(row.turnKey)
    const previous = previousDrawn.get(row.turnKey)
    if (
      answer !== undefined &&
      (row.endsAnswer ||
        (row.endsWordsReply && previous === answer && rows[answer]?.replyEnd === 'words'))
    ) {
      retainReply(answer)
      latest.delete(row.turnKey)
    }
    if (row.draws && row.role === 'reasoning') {
      lastThought.set(row.turnKey, index)
    } else if (row.draws && !row.outlivesTurn) {
      // Durable task/roster cards outlive the turn and do not stand as post-reply work.
      if (previous !== undefined && row.quietMarker && latest.has(row.turnKey)) {
        beforeMarker.set(index, previous)
      }
      // Back-to-back replies within a turn all stay visible; a reply that work follows folds.
      if (previous !== undefined && rows[previous]?.replyEnd === 'words' && row.replyEnd) {
        if ((lastThought.get(row.turnKey) ?? -1) > previous) {
          splitFrom.set(index, previous)
        } else {
          answers.add(previous)
        }
      }
      previousDrawn.set(row.turnKey, index)
    }
    const isCandidate =
      row.rendersProse &&
      (row.role === 'assistant' || (row.role === 'system' && row.reportsFailure))
    if (isCandidate) {
      latest.set(row.turnKey, index)
    }
    // Words lead into a question from its own row or the row drawn just before it.
    const asker = row.asks ? latest.get(row.turnKey) : undefined
    if (asker !== undefined && (asker === index || asker === previous)) {
      answers.add(asker)
    }
  }
  for (const index of latest.values()) {
    retainReply(index)
  }
  for (const answer of answers) {
    const piece = splitFrom.get(answer)
    if (piece !== undefined) {
      answers.add(piece)
    }
  }
  return answers
}

/** Fold settled, unexpanded turns when they gain a duration/status row. Running turns stay open; newly settled turns start collapsed without separate disclosure cleanup. */
export function nativeChatTurnFold({
  rows,
  settledTurnKeys,
  expandedTurnKeys
}: {
  rows: readonly NativeChatTurnFoldRow[]
  settledTurnKeys: ReadonlySet<string>
  expandedTurnKeys: ReadonlySet<string>
}): NativeChatTurnFold {
  const answers = nativeChatTurnAnswerRows(rows)
  const lastWorkByTurn = new Map<string, number>()
  for (const [index, row] of rows.entries()) {
    if (row.turnKey !== undefined && row.draws && !row.failedHook) {
      lastWorkByTurn.set(row.turnKey, index)
    }
  }
  const foldedRows = new Set<number>()
  const foldableTurnKeys = new Set<string>()
  for (const [index, row] of rows.entries()) {
    const { turnKey } = row
    // User anchors, durable task/roster reports and turn explanations remain outside the fold.
    if (
      turnKey === undefined ||
      row.role === 'user' ||
      !row.draws ||
      row.outlivesTurn ||
      row.explainsTurn ||
      !settledTurnKeys.has(turnKey)
    ) {
      continue
    }
    // No-prose turns fold wholly behind the status anchor instead of leaving every command expanded.
    if (answers.has(index) || (row.failedHook && index > (lastWorkByTurn.get(turnKey) ?? -1))) {
      continue
    }
    foldableTurnKeys.add(turnKey)
    if (!expandedTurnKeys.has(turnKey)) {
      foldedRows.add(index)
    }
  }
  return { foldedRows, foldableTurnKeys }
}

export type NativeChatTurnFoldHistory = {
  scope: string
  historyHead?: string
  messages: readonly NativeChatMessage[]
  rows: readonly NativeChatTurnFoldRow[]
  requestedExpandedTurnKeys: ReadonlySet<string>
  expandedTurnKeys: ReadonlySet<string>
  fold: NativeChatTurnFold
}

// Paging must not silently fold prose already on screen when its previously unloaded turn arrives.
export function nativeChatHistoryTurnFold(
  previous: NativeChatTurnFoldHistory | null,
  input: {
    scope: string
    historyHead?: string
    messages: readonly NativeChatMessage[]
    rows: readonly NativeChatTurnFoldRow[]
    settledTurnKeys: ReadonlySet<string>
    expandedTurnKeys: ReadonlySet<string>
  }
): NativeChatTurnFoldHistory {
  const before = previous?.scope === input.scope ? previous : null
  let expandedTurnKeys =
    before?.requestedExpandedTurnKeys === input.expandedTurnKeys
      ? before.expandedTurnKeys
      : input.expandedTurnKeys
  let fold = nativeChatTurnFold({ ...input, expandedTurnKeys })
  const historyHead = input.historyHead ?? input.messages[0]?.id
  if (before && before.historyHead !== historyHead) {
    const indexes = new Map(input.messages.map((message, index) => [message.id, index]))
    const prepended =
      before.messages[0]?.id === input.messages[0]?.id ||
      before.messages.some((message, index) => {
        const at = indexes.get(message.id)
        return at !== undefined && at > index
      })
    if (prepended) {
      const retained = new Set(expandedTurnKeys)
      before.messages.forEach((message, index) => {
        const at = indexes.get(message.id)
        if (at === undefined || before.fold.foldedRows.has(index) || !fold.foldedRows.has(at)) {
          return
        }
        const turnKey = input.rows[at]?.turnKey
        if (turnKey !== undefined) {
          retained.add(turnKey)
        }
      })
      if (retained.size !== expandedTurnKeys.size) {
        expandedTurnKeys = retained
        fold = nativeChatTurnFold({ ...input, expandedTurnKeys })
      }
    }
  }
  return {
    scope: input.scope,
    historyHead,
    messages: input.messages,
    rows: input.rows,
    requestedExpandedTurnKeys: input.expandedTurnKeys,
    expandedTurnKeys,
    fold
  }
}
