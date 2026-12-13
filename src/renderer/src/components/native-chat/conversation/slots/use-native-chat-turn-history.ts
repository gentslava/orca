import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toggleNativeChatExpandedKey } from '../../messages/disclosure/native-chat-expanded-keys'
import {
  nativeChatHistoryTurnFold,
  nativeChatTurnFoldRow,
  type NativeChatTurnFoldHistory
} from '../../../../../../shared/native-chat/transcript/folding/native-chat-turn-fold'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'

export function useNativeChatTurnHistory({
  scopeKey,
  historyHead,
  messages: structureRows,
  turnKeys,
  receipts,
  turnStatuses,
  botAnswers
}: Pick<NativeChatTranscriptSlotsInput, 'messages' | 'turnKeys' | 'receipts' | 'turnStatuses'> & {
  scopeKey: string
  historyHead?: string
  botAnswers: boolean
}) {
  const [expandedTurnKeys, setExpandedTurnKeys] = useState<ReadonlySet<string>>(new Set())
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
        expandedTurnKeys
      }),
    [
      scopeKey,
      historyHead,
      structureRows,
      turnKeys,
      receipts,
      turnStatuses,
      expandedTurnKeys,
      botAnswers
    ]
  )
  useLayoutEffect(() => {
    committedFold.current = historyFold
  }, [historyFold])
  const toggleExpandedTurn = useCallback(
    (key: string) =>
      setExpandedTurnKeys(toggleNativeChatExpandedKey(historyFold.expandedTurnKeys, key)),
    [historyFold.expandedTurnKeys]
  )
  return { historyFold, toggleExpandedTurn }
}
