import { useCallback } from 'react'
import type { QueuedMessageCard } from '../../../../../shared/agent-session/view/structured-agent-session-queued-cards'

export function useQueuedMessageSteerShortcuts({
  enabled,
  editingMessageId,
  inFlight,
  readInFlight,
  steer,
  head,
  last
}: {
  enabled: boolean
  editingMessageId: string | undefined
  inFlight: Pick<ReadonlySet<string>, 'has'>
  readInFlight: () => Pick<ReadonlySet<string>, 'has'>
  steer: (id: string) => Promise<void>
  head: QueuedMessageCard | null
  last: QueuedMessageCard | null
}) {
  const steerSaved = useCallback(
    (id: string | undefined): boolean => {
      if (!enabled || !id || id === editingMessageId || readInFlight().has(id)) {
        return false
      }
      void steer(id)
      return true
    },
    [enabled, editingMessageId, readInFlight, steer]
  )
  const headId = head?.messageId
  const lastId = last?.messageId
  const steerHead = useCallback(() => steerSaved(headId), [steerSaved, headId])
  const steerLast = useCallback(() => steerSaved(lastId), [steerSaved, lastId])
  const canSteer = (id: string | undefined) =>
    enabled && id !== undefined && id !== editingMessageId && !inFlight.has(id)
  return {
    steerHead: canSteer(headId) ? steerHead : undefined,
    steerLast: canSteer(lastId) ? steerLast : undefined
  }
}
